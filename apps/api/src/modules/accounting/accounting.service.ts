import crypto from 'node:crypto';
import { Prisma, prisma, JournalStatus, PeriodStatus } from '@enterprisex/database';
import { ERROR_CODES, isBalancedJournal, parseDecimalToScaled, formatScaledDecimal } from '@enterprisex/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../../lib/audit.js';

type Tx = Prisma.TransactionClient;

export function makeDocNumber(prefix: string): string {
  const year = new Date().getUTCFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${year}-${rand}`;
}

export async function getOpenPeriod(tx: Tx, organizationId: string, entryDate = new Date()) {
  const exact = await tx.financialPeriod.findFirst({
    where: {
      organizationId,
      startDate: { lte: entryDate },
      endDate: { gte: entryDate },
    },
  });
  if (exact) {
    if (exact.status === PeriodStatus.CLOSED) {
      throw new AppError(
        409,
        ERROR_CODES.PERIOD_CLOSED,
        `Financial period ${exact.code} is CLOSED and rejects new postings.`
      );
    }
    return exact;
  }
  const fallback = await tx.financialPeriod.findFirst({
    where: { organizationId, status: PeriodStatus.OPEN },
    orderBy: { startDate: 'desc' },
  });
  if (!fallback) {
    throw new AppError(409, ERROR_CODES.PERIOD_CLOSED, 'No OPEN financial period available for posting.');
  }
  return fallback;
}

export async function createBalancedJournalInTx(
  tx: Tx,
  params: {
    organizationId: string;
    actorId?: string | null;
    actorRole?: string | null;
    description: string;
    sourceType: string;
    sourceId?: string;
    entryDate?: Date;
    periodId?: string;
    postImmediately?: boolean;
    idempotencyKey?: string;
    reversalOfId?: string;
    lines: Array<{
      accountCode?: string;
      accountId?: string;
      debit: string;
      credit: string;
      description?: string;
      departmentId?: string;
    }>;
  }
) {
  if (params.idempotencyKey) {
    const existingByKey = await tx.journalEntry.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
      include: { lines: true },
    });
    if (existingByKey) return existingByKey;
  }

  if (params.sourceId) {
    const existingBySrc = await tx.journalEntry.findUnique({
      where: {
        organizationId_sourceType_sourceId: {
          organizationId: params.organizationId,
          sourceType: params.sourceType,
          sourceId: params.sourceId,
        },
      },
      include: { lines: true },
    });
    if (existingBySrc) return existingBySrc;
  }

  const check = isBalancedJournal(params.lines);
  if (!check.balanced) {
    throw new AppError(
      400,
      ERROR_CODES.UNBALANCED_JOURNAL,
      `Journal is unbalanced: debit=${check.totalDebit}, credit=${check.totalCredit}, diff=${check.difference}`
    );
  }

  const period = params.periodId
    ? await tx.financialPeriod.findFirst({ where: { id: params.periodId, organizationId: params.organizationId } })
    : await getOpenPeriod(tx, params.organizationId, params.entryDate ?? new Date());

  if (!period) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Financial period not found for organization.');
  }
  if (params.postImmediately && period.status === PeriodStatus.CLOSED) {
    throw new AppError(409, ERROR_CODES.PERIOD_CLOSED, `Cannot post to CLOSED period ${period.code}.`);
  }

  const orgAccounts = await tx.chartOfAccount.findMany({ where: { organizationId: params.organizationId } });
  const byId = new Map(orgAccounts.map((a) => [a.id, a]));
  const byCode = new Map(orgAccounts.map((a) => [a.code, a]));

  const resolvedLines = params.lines.map((l) => {
    const acc = (l.accountId ? byId.get(l.accountId) : undefined) ?? (l.accountCode ? byCode.get(l.accountCode) : undefined);
    if (!acc) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, `Chart of account not found: ${l.accountCode ?? l.accountId}`);
    }
    const dCents = parseDecimalToScaled(l.debit, 2);
    const cCents = parseDecimalToScaled(l.credit, 2);
    if ((dCents > 0n && cCents > 0n) || (dCents === 0n && cCents === 0n)) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Each journal line must have either positive debit or positive credit.');
    }
    return {
      accountId: acc.id,
      departmentId: l.departmentId ?? null,
      description: l.description ?? params.description,
      debit: new Prisma.Decimal(formatScaledDecimal(dCents, 2)),
      credit: new Prisma.Decimal(formatScaledDecimal(cCents, 2)),
    };
  });

  // Always insert as DRAFT first, attach lines, then transition to POSTED so
  // PostgreSQL immutability triggers allow line insertion before locking the entry forever.
  const draft = await tx.journalEntry.create({
    data: {
      organizationId: params.organizationId,
      number: makeDocNumber('JE'),
      periodId: period.id,
      entryDate: params.entryDate ?? new Date(),
      description: params.description,
      status: JournalStatus.DRAFT,
      sourceType: params.sourceType,
      sourceId: params.sourceId ?? null,
      totalDebit: new Prisma.Decimal(check.totalDebit),
      totalCredit: new Prisma.Decimal(check.totalCredit),
      reversalOfId: params.reversalOfId ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      createdById: params.actorId ?? null,
      lines: { create: resolvedLines },
    },
    include: { lines: { include: { account: true } }, period: true },
  });

  const entry = params.postImmediately
    ? await tx.journalEntry.update({
        where: { id: draft.id },
        data: { status: JournalStatus.POSTED, postedById: params.actorId ?? null, postedAt: new Date() },
        include: { lines: { include: { account: true } }, period: true },
      })
    : draft;

  await writeAuditLog(tx, {
    organizationId: params.organizationId,
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: params.postImmediately ? 'JOURNAL_POSTED' : 'JOURNAL_CREATED',
    entityType: 'JOURNAL_ENTRY',
    entityId: entry.id,
    afterState: { number: entry.number, totalDebit: check.totalDebit, totalCredit: check.totalCredit, sourceType: params.sourceType },
  });

  return entry;
}

export async function postDraftJournal(organizationId: string, journalId: string, actorId: string, actorRole: string) {
  return prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findFirst({
      where: { id: journalId, organizationId },
      include: { lines: true, period: true },
    });
    if (!entry) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Journal entry not found.');
    if (entry.status !== JournalStatus.DRAFT) {
      throw new AppError(409, ERROR_CODES.CONFLICT, `Journal ${entry.number} is already ${entry.status}.`);
    }
    if (entry.period.status === PeriodStatus.CLOSED) {
      throw new AppError(409, ERROR_CODES.PERIOD_CLOSED, `Cannot post into closed period ${entry.period.code}.`);
    }
    const check = isBalancedJournal(entry.lines.map((l) => ({ debit: l.debit.toString(), credit: l.credit.toString() })));
    if (!check.balanced) {
      throw new AppError(400, ERROR_CODES.UNBALANCED_JOURNAL, 'Draft journal is unbalanced.');
    }
    const updated = await tx.journalEntry.update({
      where: { id: entry.id },
      data: { status: JournalStatus.POSTED, postedById: actorId, postedAt: new Date() },
      include: { lines: { include: { account: true } }, period: true },
    });
    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'JOURNAL_POSTED',
      entityType: 'JOURNAL_ENTRY',
      entityId: entry.id,
      afterState: { number: entry.number, status: 'POSTED' },
    });
    return updated;
  });
}

export async function reversePostedJournal(
  organizationId: string,
  journalId: string,
  reason: string,
  actorId: string,
  actorRole: string
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "JournalEntry" WHERE id = ${journalId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    const original = await tx.journalEntry.findFirst({
      where: { id: journalId, organizationId },
      include: { lines: { include: { account: true } } },
    });
    if (!original) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Journal entry not found.');
    if (original.status !== JournalStatus.POSTED) {
      throw new AppError(409, ERROR_CODES.CONFLICT, `Only POSTED journals can be reversed (current: ${original.status}).`);
    }

    const reversal = await createBalancedJournalInTx(tx, {
      organizationId,
      actorId,
      actorRole,
      description: `Reversal of ${original.number}: ${reason}`,
      sourceType: 'REVERSAL',
      sourceId: original.id,
      reversalOfId: original.id,
      postImmediately: true,
      lines: original.lines.map((l) => ({
        accountId: l.accountId,
        debit: l.credit.toString(),
        credit: l.debit.toString(),
        description: `Reversal line (${l.account.code})`,
      })),
    });

    await tx.journalEntry.update({
      where: { id: original.id },
      data: { status: JournalStatus.REVERSED },
    });

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'JOURNAL_REVERSED',
      entityType: 'JOURNAL_ENTRY',
      entityId: original.id,
      afterState: { originalNumber: original.number, reversalNumber: reversal.number, reason },
    });
    return { originalId: original.id, reversal };
  });
}

export async function computeFinancialReports(organizationId: string) {
  const accounts = await prisma.chartOfAccount.findMany({
    where: { organizationId },
    orderBy: { code: 'asc' },
  });
  const lines = await prisma.journalLine.findMany({
    where: { journalEntry: { organizationId, status: { in: [JournalStatus.POSTED, JournalStatus.REVERSED] } } },
    select: { accountId: true, debit: true, credit: true },
  });

  const totals = new Map<string, { debit: bigint; credit: bigint }>();
  for (const l of lines) {
    const cur = totals.get(l.accountId) ?? { debit: 0n, credit: 0n };
    cur.debit += parseDecimalToScaled(l.debit.toString(), 2);
    cur.credit += parseDecimalToScaled(l.credit.toString(), 2);
    totals.set(l.accountId, cur);
  }

  let tbDebit = 0n;
  let tbCredit = 0n;
  const trialBalance = accounts.map((a) => {
    const t = totals.get(a.id) ?? { debit: 0n, credit: 0n };
    tbDebit += t.debit;
    tbCredit += t.credit;
    const isDebitNormal = a.accountType === 'ASSET' || a.accountType === 'EXPENSE';
    const net = isDebitNormal ? t.debit - t.credit : t.credit - t.debit;
    return {
      accountId: a.id,
      code: a.code,
      name: a.name,
      accountType: a.accountType,
      debit: formatScaledDecimal(t.debit, 2),
      credit: formatScaledDecimal(t.credit, 2),
      balance: formatScaledDecimal(net, 2),
    };
  });

  let revenue = 0n;
  let expense = 0n;
  let cogs = 0n;
  let assets = 0n;
  let liabilities = 0n;
  let equity = 0n;

  for (const row of trialBalance) {
    const bal = parseDecimalToScaled(row.balance, 2);
    if (row.accountType === 'REVENUE') revenue += bal;
    if (row.accountType === 'EXPENSE') {
      expense += bal;
      if (row.code === '5000') cogs += bal;
    }
    if (row.accountType === 'ASSET') assets += bal;
    if (row.accountType === 'LIABILITY') liabilities += bal;
    if (row.accountType === 'EQUITY') equity += bal;
  }

  const grossProfit = revenue - cogs;
  const netIncome = revenue - expense;
  const equityWithRetained = equity + netIncome;

  return {
    disclaimer: 'Educational double-entry accounting reports from synthetic data. Not certified accounting or tax software.',
    trialBalance: {
      rows: trialBalance,
      totalDebit: formatScaledDecimal(tbDebit, 2),
      totalCredit: formatScaledDecimal(tbCredit, 2),
      balanced: tbDebit === tbCredit,
    },
    profitAndLoss: {
      revenue: formatScaledDecimal(revenue, 2),
      cogs: formatScaledDecimal(cogs, 2),
      grossProfit: formatScaledDecimal(grossProfit, 2),
      operatingExpenses: formatScaledDecimal(expense - cogs, 2),
      totalExpenses: formatScaledDecimal(expense, 2),
      netIncome: formatScaledDecimal(netIncome, 2),
    },
    balanceSheet: {
      assets: formatScaledDecimal(assets, 2),
      liabilities: formatScaledDecimal(liabilities, 2),
      equity: formatScaledDecimal(equity, 2),
      currentPeriodNetIncome: formatScaledDecimal(netIncome, 2),
      totalLiabilitiesAndEquity: formatScaledDecimal(liabilities + equityWithRetained, 2),
      balanced: assets === liabilities + equityWithRetained,
    },
  };
}
