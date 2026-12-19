import { createHash } from 'node:crypto';
import { Prisma, prisma, DocumentStatus, MatchStatus, StockMovementType, PaymentDirection, ApprovalStatus } from '@enterprisex/database';
import {
  ERROR_CODES,
  multiplyQtyPrice,
  percentOfMoney,
  addMoney,
  subMoney,
  weightedAverageCost,
  parseDecimalToScaled,
  formatScaledDecimal,
} from '@enterprisex/shared';
import { AppError } from '../../lib/errors.js';
import { enqueueOutboxEvent, writeAuditLog } from '../../lib/audit.js';
import { createBalancedJournalInTx, makeDocNumber } from '../accounting/accounting.service.js';

export async function createPurchaseOrder(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: {
    vendorId: string;
    departmentId: string;
    branchId: string;
    warehouseId: string;
    requisitionId?: string;
    currencyCode?: string;
    expectedDate?: string;
    notes?: string;
    lines: Array<{ productId: string; quantity: string; unitPrice: string; taxRatePercent: string; description?: string }>;
  }
) {
  return prisma.$transaction(async (tx) => {
    const [vendor, dept, branch, wh] = await Promise.all([
      tx.vendor.findFirst({ where: { id: input.vendorId, organizationId } }),
      tx.department.findFirst({ where: { id: input.departmentId, organizationId } }),
      tx.branch.findFirst({ where: { id: input.branchId, organizationId } }),
      tx.warehouse.findFirst({ where: { id: input.warehouseId, organizationId } }),
    ]);
    if (!vendor || !dept || !branch || !wh) {
      throw new AppError(400, ERROR_CODES.TENANT_VIOLATION, 'Vendor, branch, department, or warehouse does not belong to this organization.');
    }

    let subtotal = '0.00';
    let taxTotal = '0.00';
    const computedLines = [];

    for (const line of input.lines) {
      const product = await tx.product.findFirst({ where: { id: line.productId, organizationId } });
      if (!product) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, `Product ${line.productId} not found in organization.`);
      }
      const lineSub = multiplyQtyPrice(line.quantity, line.unitPrice);
      const lineTax = percentOfMoney(lineSub, line.taxRatePercent);
      subtotal = addMoney(subtotal, lineSub);
      taxTotal = addMoney(taxTotal, lineTax);
      computedLines.push({
        productId: product.id,
        description: line.description ?? product.name,
        quantity: new Prisma.Decimal(line.quantity),
        unitPrice: new Prisma.Decimal(line.unitPrice),
        taxRatePercent: new Prisma.Decimal(line.taxRatePercent),
        taxAmount: new Prisma.Decimal(lineTax),
        lineTotal: new Prisma.Decimal(lineSub),
      });
    }

    const totalAmount = addMoney(subtotal, taxTotal);
    const po = await tx.purchaseOrder.create({
      data: {
        organizationId,
        number: makeDocNumber('PO'),
        vendorId: vendor.id,
        branchId: branch.id,
        departmentId: dept.id,
        warehouseId: wh.id,
        requisitionId: input.requisitionId ?? null,
        createdById: actorId,
        status: DocumentStatus.DRAFT,
        currencyCode: input.currencyCode ?? 'INR',
        subtotal: new Prisma.Decimal(subtotal),
        taxTotal: new Prisma.Decimal(taxTotal),
        totalAmount: new Prisma.Decimal(totalAmount),
        expectedDate: input.expectedDate ? new Date(input.expectedDate) : null,
        notes: input.notes ?? null,
        lines: { create: computedLines },
      },
      include: { lines: { include: { product: true } }, vendor: true, warehouse: true, department: true },
    });

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'PO_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      afterState: { number: po.number, totalAmount, vendor: vendor.name },
    });

    return po;
  });
}

export async function submitPurchaseOrderForApproval(organizationId: string, poId: string, actorId: string, actorRole: string) {
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({ where: { id: poId, organizationId }, include: { vendor: true } });
    if (!po) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Purchase order not found.');
    if (po.status !== DocumentStatus.DRAFT && po.status !== DocumentStatus.REJECTED) {
      throw new AppError(409, ERROR_CODES.CONFLICT, `PO ${po.number} cannot be submitted from status ${po.status}.`);
    }

    const updated = await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: DocumentStatus.PENDING_APPROVAL, version: { increment: 1 } },
    });

    const approval = await tx.approvalRequest.create({
      data: {
        organizationId,
        entityType: 'PURCHASE_ORDER',
        entityId: po.id,
        entityNumber: po.number,
        requestedById: actorId,
        departmentId: po.departmentId,
        amount: po.totalAmount,
        currencyCode: po.currencyCode,
        summary: `Approve ${po.number} for ${po.vendor.name} (₹${po.totalAmount.toString()})`,
        status: ApprovalStatus.PENDING,
        requiredRole: 'DEPARTMENT_MANAGER',
      },
    });

    await enqueueOutboxEvent(tx, {
      organizationId,
      eventType: 'APPROVAL_REQUESTED',
      aggregateType: 'PURCHASE_ORDER',
      aggregateId: po.id,
      payload: { poNumber: po.number, approvalId: approval.id, amount: po.totalAmount.toString() },
    });

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'PO_SUBMITTED',
      entityType: 'PURCHASE_ORDER',
      entityId: po.id,
      afterState: { approvalId: approval.id, status: 'PENDING_APPROVAL' },
    });

    return { purchaseOrder: updated, approval };
  });
}

export async function postGoodsReceipt(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: {
    purchaseOrderId: string;
    warehouseId?: string;
    referenceNumber?: string;
    notes?: string;
    idempotencyKey?: string;
    simulateFailureAfterStock?: boolean;
    lines: Array<{ purchaseOrderLineId: string; quantityReceived: string }>;
  }
) {
  return prisma.$transaction(async (tx) => {
    // Lock PO row FIRST so concurrent duplicate receipts serialize cleanly
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${input.purchaseOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;

    // Re-check idempotency key AFTER acquiring row lock to replay cleanly (HTTP 200)
    if (input.idempotencyKey) {
      const existing = await tx.goodsReceipt.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: { lines: true },
      });
      if (existing) {
        return { receipt: existing, replayed: true };
      }
    }

    const po = await tx.purchaseOrder.findFirst({
      where: { id: input.purchaseOrderId, organizationId },
      include: { lines: true },
    });
    if (!po) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Purchase order not found.');
    if (!['APPROVED', 'PARTIAL'].includes(po.status)) {
      throw new AppError(409, ERROR_CODES.CONFLICT, `Cannot receive goods against PO in status ${po.status}. Approval required first.`);
    }

    const whId = input.warehouseId ?? po.warehouseId;
    const wh = await tx.warehouse.findFirst({ where: { id: whId, organizationId } });
    if (!wh) throw new AppError(400, ERROR_CODES.TENANT_VIOLATION, 'Warehouse does not belong to organization.');

    let totalCost = '0.00';
    const receiptLinesData = [];

    for (const reqLine of input.lines) {
      const poLine = po.lines.find((l) => l.id === reqLine.purchaseOrderLineId);
      if (!poLine) throw new AppError(404, ERROR_CODES.NOT_FOUND, `PO line ${reqLine.purchaseOrderLineId} not found.`);

      const qtyRec = parseDecimalToScaled(reqLine.quantityReceived, 4);
      const qtyOrdered = parseDecimalToScaled(poLine.quantity.toString(), 4);
      const qtyAlready = parseDecimalToScaled(poLine.receivedQuantity.toString(), 4);
      if (qtyAlready + qtyRec > qtyOrdered) {
        throw new AppError(
          409,
          ERROR_CODES.CONFLICT,
          `Receipt quantity exceeds remaining PO quantity (ordered=${poLine.quantity}, received=${poLine.receivedQuantity}, attempted=${reqLine.quantityReceived}).`
        );
      }

      const lineCost = multiplyQtyPrice(reqLine.quantityReceived, poLine.unitPrice.toString());
      totalCost = addMoney(totalCost, lineCost);

      // Lock/upsert InventoryBalance for WAC calculation
      const existingBal = await tx.inventoryBalance.findUnique({
        where: { organizationId_warehouseId_productId: { organizationId, warehouseId: whId, productId: poLine.productId } },
      });

      const oldQty = existingBal ? existingBal.quantityOnHand.toString() : '0';
      const oldAvg = existingBal ? existingBal.avgUnitCost.toString() : poLine.unitPrice.toString();
      const newAvg = weightedAverageCost(oldQty, oldAvg, reqLine.quantityReceived, poLine.unitPrice.toString());
      const newQtyScaled = parseDecimalToScaled(oldQty, 4) + qtyRec;
      const newQtyStr = formatScaledDecimal(newQtyScaled, 4);
      const newTotalVal = multiplyQtyPrice(newQtyStr, newAvg);

      if (existingBal) {
        await tx.$queryRaw`SELECT id FROM "InventoryBalance" WHERE id = ${existingBal.id}::uuid FOR UPDATE`;
        await tx.inventoryBalance.update({
          where: { id: existingBal.id },
          data: {
            quantityOnHand: new Prisma.Decimal(newQtyStr),
            avgUnitCost: new Prisma.Decimal(newAvg),
            totalValue: new Prisma.Decimal(newTotalVal),
            version: { increment: 1 },
          },
        });
      } else {
        await tx.inventoryBalance.create({
          data: {
            organizationId,
            warehouseId: whId,
            productId: poLine.productId,
            quantityOnHand: new Prisma.Decimal(newQtyStr),
            quantityReserved: new Prisma.Decimal('0'),
            avgUnitCost: new Prisma.Decimal(newAvg),
            totalValue: new Prisma.Decimal(newTotalVal),
          },
        });
      }

      await tx.stockMovement.create({
        data: {
          organizationId,
          warehouseId: whId,
          productId: poLine.productId,
          movementType: StockMovementType.GOODS_RECEIPT,
          quantityDelta: new Prisma.Decimal(reqLine.quantityReceived),
          unitCost: poLine.unitPrice,
          totalCost: new Prisma.Decimal(lineCost),
          balanceAfter: new Prisma.Decimal(newQtyStr),
          referenceType: 'GOODS_RECEIPT',
          referenceId: po.number,
          idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}-${poLine.id}` : null,
          notes: `Received against ${po.number}`,
          createdById: actorId,
        },
      });

      await tx.inventoryValuationLayer.create({
        data: {
          organizationId,
          warehouseId: whId,
          productId: poLine.productId,
          sourceType: 'GOODS_RECEIPT',
          sourceId: po.number,
          originalQuantity: new Prisma.Decimal(reqLine.quantityReceived),
          remainingQuantity: new Prisma.Decimal(reqLine.quantityReceived),
          unitCost: poLine.unitPrice,
        },
      });

      await tx.purchaseOrderLine.update({
        where: { id: poLine.id },
        data: { receivedQuantity: new Prisma.Decimal(formatScaledDecimal(qtyAlready + qtyRec, 4)) },
      });

      receiptLinesData.push({
        purchaseOrderLineId: poLine.id,
        productId: poLine.productId,
        quantityReceived: new Prisma.Decimal(reqLine.quantityReceived),
        unitCost: poLine.unitPrice,
        lineTotal: new Prisma.Decimal(lineCost),
      });
    }

    if (input.simulateFailureAfterStock) {
      // Used by integration tests to prove full transaction rollback leaves stock & ledger consistent
      throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Simulated failure injected after stock posting (rollback proof).');
    }

    const receipt = await tx.goodsReceipt.create({
      data: {
        organizationId,
        number: makeDocNumber('GR'),
        purchaseOrderId: po.id,
        warehouseId: whId,
        receivedById: actorId,
        referenceNumber: input.referenceNumber ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        status: DocumentStatus.COMPLETED,
        totalCost: new Prisma.Decimal(totalCost),
        notes: input.notes ?? null,
        lines: { create: receiptLinesData },
      },
      include: { lines: true },
    });

    // Double-entry posting: Dr Inventory Asset (1300) / Cr GR/IR Clearing (2100)
    const journal = await createBalancedJournalInTx(tx, {
      organizationId,
      actorId,
      actorRole,
      description: `Goods receipt ${receipt.number} for ${po.number}`,
      sourceType: 'GOODS_RECEIPT',
      sourceId: receipt.id,
      postImmediately: true,
      lines: [
        { accountCode: '1300', debit: totalCost, credit: '0.00', description: `Inventory received (${receipt.number})` },
        { accountCode: '2100', debit: '0.00', credit: totalCost, description: `GR/IR clearing (${po.number})` },
      ],
    });

    await tx.goodsReceipt.update({ where: { id: receipt.id }, data: { journalEntryId: journal.id } });

    const refreshedLines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: po.id } });
    const allReceived = refreshedLines.every((l) => l.receivedQuantity.gte(l.quantity));
    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: allReceived ? DocumentStatus.COMPLETED : DocumentStatus.PARTIAL, version: { increment: 1 } },
    });

    await enqueueOutboxEvent(tx, {
      organizationId,
      eventType: 'GOODS_RECEIVED',
      aggregateType: 'GOODS_RECEIPT',
      aggregateId: receipt.id,
      payload: { receiptNumber: receipt.number, poNumber: po.number, totalCost },
    });

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'GOODS_RECEIPT_POSTED',
      entityType: 'GOODS_RECEIPT',
      entityId: receipt.id,
      afterState: { number: receipt.number, totalCost, journalNumber: journal.number },
    });

    return { receipt: { ...receipt, journalEntryId: journal.id }, journal, replayed: false };
  });
}

export async function createVendorInvoiceWithThreeWayMatch(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: {
    vendorId: string;
    purchaseOrderId?: string;
    goodsReceiptId?: string;
    invoiceNumber: string;
    invoiceDate?: string;
    dueDate?: string;
    currencyCode?: string;
    notes?: string;
    idempotencyKey?: string;
    lines: Array<{ productId?: string; description: string; quantity: string; unitPrice: string; taxRatePercent: string }>;
  }
) {
  return prisma.$transaction(async (tx) => {
    if (input.idempotencyKey) {
      const existingKey = await tx.vendorInvoice.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { matches: true, lines: true } });
      if (existingKey) return { invoice: existingKey, replayed: true };
    }

    const dup = await tx.vendorInvoice.findUnique({
      where: { organizationId_vendorId_invoiceNumber: { organizationId, vendorId: input.vendorId, invoiceNumber: input.invoiceNumber } },
    });
    if (dup) {
      throw new AppError(409, ERROR_CODES.DUPLICATE_DOCUMENT, `Duplicate vendor invoice ${input.invoiceNumber} for this vendor.`);
    }

    let subtotal = '0.00';
    let taxTotal = '0.00';
    const linesData = input.lines.map((l) => {
      const sub = multiplyQtyPrice(l.quantity, l.unitPrice);
      const tax = percentOfMoney(sub, l.taxRatePercent);
      subtotal = addMoney(subtotal, sub);
      taxTotal = addMoney(taxTotal, tax);
      return {
        productId: l.productId ?? null,
        description: l.description,
        quantity: new Prisma.Decimal(l.quantity),
        unitPrice: new Prisma.Decimal(l.unitPrice),
        taxRatePercent: new Prisma.Decimal(l.taxRatePercent),
        taxAmount: new Prisma.Decimal(tax),
        lineTotal: new Prisma.Decimal(sub),
      };
    });
    const totalAmount = addMoney(subtotal, taxTotal);

    // 3-Way Match logic
    let matchStatus: MatchStatus = MatchStatus.UNMATCHED;
    let poTotalStr: string | null = null;
    let grTotalStr: string | null = null;
    let varianceAmount = '0.00';
    let variancePercent = '0.0000';
    const discrepancies: string[] = [];

    if (input.purchaseOrderId) {
      const po = await tx.purchaseOrder.findFirst({ where: { id: input.purchaseOrderId, organizationId } });
      if (!po) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Purchase order not found.');
      poTotalStr = po.totalAmount.toString();

      const gr = input.goodsReceiptId
        ? await tx.goodsReceipt.findFirst({ where: { id: input.goodsReceiptId, organizationId } })
        : await tx.goodsReceipt.findFirst({ where: { purchaseOrderId: po.id, organizationId }, orderBy: { createdAt: 'desc' } });

      grTotalStr = gr ? gr.totalCost.toString() : null;

      // Compare invoice subtotal against GR cost (or PO subtotal if no GR)
      const expectedBase = gr ? gr.totalCost.toString() : po.subtotal.toString();
      varianceAmount = subMoney(subtotal, expectedBase);
      const absVar = parseDecimalToScaled(varianceAmount, 2);
      const absVarPos = absVar < 0n ? -absVar : absVar;
      const baseCents = parseDecimalToScaled(expectedBase, 2);
      const pctScaled = baseCents > 0n ? (absVarPos * 1000000n) / baseCents : 1000000n;
      variancePercent = formatScaledDecimal(pctScaled, 4);

      if (absVarPos === 0n && (!gr || gr.purchaseOrderId === po.id)) {
        matchStatus = MatchStatus.MATCHED;
      } else if (pctScaled <= 20000n) {
        // <= 2.0000% tolerance
        matchStatus = MatchStatus.TOLERANCE_WARNING;
        discrepancies.push(`Subtotal variance ₹${varianceAmount} (${variancePercent}%) is within 2.00% tolerance.`);
      } else {
        matchStatus = MatchStatus.MISMATCH_BLOCKED;
        discrepancies.push(`Subtotal variance ₹${varianceAmount} (${variancePercent}%) exceeds 2.00% tolerance. Payment blocked.`);
      }
      if (!gr) {
        matchStatus = MatchStatus.MISMATCH_BLOCKED;
        discrepancies.push('Missing Goods Receipt for 3-way matching.');
      }
    }

    const invoice = await tx.vendorInvoice.create({
      data: {
        organizationId,
        vendorId: input.vendorId,
        purchaseOrderId: input.purchaseOrderId ?? null,
        goodsReceiptId: input.goodsReceiptId ?? null,
        invoiceNumber: input.invoiceNumber,
        status: matchStatus === MatchStatus.MISMATCH_BLOCKED ? DocumentStatus.PENDING_APPROVAL : DocumentStatus.APPROVED,
        matchStatus,
        currencyCode: input.currencyCode ?? 'INR',
        subtotal: new Prisma.Decimal(subtotal),
        taxTotal: new Prisma.Decimal(taxTotal),
        totalAmount: new Prisma.Decimal(totalAmount),
        invoiceDate: input.invoiceDate ? new Date(input.invoiceDate) : new Date(),
        dueDate: input.dueDate ? new Date(input.dueDate) : new Date(Date.now() + 30 * 86400000),
        idempotencyKey: input.idempotencyKey ?? null,
        notes: input.notes ?? null,
        lines: { create: linesData },
        matches: {
          create: [{
            purchaseOrderId: input.purchaseOrderId ?? null,
            goodsReceiptId: input.goodsReceiptId ?? null,
            status: matchStatus,
            poTotal: poTotalStr ? new Prisma.Decimal(poTotalStr) : null,
            grTotal: grTotalStr ? new Prisma.Decimal(grTotalStr) : null,
            invoiceTotal: new Prisma.Decimal(totalAmount),
            varianceAmount: new Prisma.Decimal(varianceAmount),
            variancePercent: new Prisma.Decimal(variancePercent),
            discrepancies,
          }],
        },
      },
      include: { lines: true, matches: true, vendor: true },
    });

    // Post AP Liability journal ONLY when matched or within tolerance (not blocked)
    let journal = null;
    if (matchStatus === MatchStatus.MATCHED || matchStatus === MatchStatus.TOLERANCE_WARNING) {
      const debitLines: Array<{ accountCode: string; debit: string; credit: string; description: string }> = [
        { accountCode: '2100', debit: subtotal, credit: '0.00', description: `Clear GR/IR (${invoice.invoiceNumber})` },
      ];
      if (parseDecimalToScaled(taxTotal, 2) > 0n) {
        debitLines.push({ accountCode: '1400', debit: taxTotal, credit: '0.00', description: `Input GST (${invoice.invoiceNumber})` });
      }
      journal = await createBalancedJournalInTx(tx, {
        organizationId,
        actorId,
        actorRole,
        description: `Vendor invoice AP booking ${invoice.invoiceNumber}`,
        sourceType: 'VENDOR_INVOICE',
        sourceId: invoice.id,
        postImmediately: true,
        lines: [
          ...debitLines,
          { accountCode: '2000', debit: '0.00', credit: totalAmount, description: `AP Payable (${invoice.vendor.name})` },
        ],
      });
      await tx.vendorInvoice.update({ where: { id: invoice.id }, data: { journalEntryId: journal.id } });
    }

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'VENDOR_INVOICE_CREATED',
      entityType: 'VENDOR_INVOICE',
      entityId: invoice.id,
      afterState: { invoiceNumber: invoice.invoiceNumber, matchStatus, totalAmount, discrepancies },
    });

    return { invoice: { ...invoice, journalEntryId: journal?.id ?? null }, journal, replayed: false };
  });
}

export async function recordSandboxPayment(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: {
    direction: 'OUTBOUND' | 'INBOUND';
    vendorId?: string;
    customerId?: string;
    vendorInvoiceId?: string;
    customerInvoiceId?: string;
    amount: string;
    currencyCode?: string;
    method: string;
    reference?: string;
    notes?: string;
    idempotencyKey?: string;
  }
) {
  return prisma.$transaction(async (tx) => {
    const amount = formatScaledDecimal(parseDecimalToScaled(input.amount, 2), 2);
    const fingerprint = createHash('sha256').update(JSON.stringify([
      actorId, input.direction, input.vendorId, input.customerId, input.vendorInvoiceId, input.customerInvoiceId,
      amount, input.currencyCode ?? 'INR', input.method, input.reference, input.notes,
    ])).digest('hex');
    if (input.idempotencyKey) {
      const lockKey = `payment:${organizationId}:${input.idempotencyKey}`;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const existing = await tx.payment.findUnique({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey } },
        include: { allocations: true },
      });
      if (existing) {
        const legacyMatches = existing.recordedById === actorId
          && existing.direction === input.direction && existing.amount.eq(amount)
          && existing.method === input.method && existing.currencyCode === (input.currencyCode ?? 'INR')
          && (input.vendorInvoiceId ?? null) === (existing.allocations[0]?.vendorInvoiceId ?? null)
          && (input.customerInvoiceId ?? null) === (existing.allocations[0]?.customerInvoiceId ?? null)
          && (!input.vendorId || existing.vendorId === input.vendorId)
          && (!input.customerId || existing.customerId === input.customerId)
          && (!input.reference || existing.reference === input.reference)
          && (!input.notes || existing.notes === input.notes);
        if (existing.idempotencyFingerprint ? existing.idempotencyFingerprint !== fingerprint : !legacyMatches) {
          throw new AppError(409, ERROR_CODES.IDEMPOTENCY_CONFLICT, 'Payment key is already associated with a different request.');
        }
        return { payment: existing, replayed: true };
      }
    }

    const amtCents = parseDecimalToScaled(input.amount, 2);
    if (amtCents <= 0n) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Payment amount must be positive.');

    let vendorId = input.vendorId ?? null;
    let customerId = input.customerId ?? null;

    if (input.direction === 'OUTBOUND' && input.vendorInvoiceId) {
      await tx.$queryRaw`SELECT id FROM "VendorInvoice" WHERE id = ${input.vendorInvoiceId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
      const vi = await tx.vendorInvoice.findFirst({ where: { id: input.vendorInvoiceId, organizationId } });
      if (!vi) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Vendor invoice not found.');
      if (vi.matchStatus === MatchStatus.MISMATCH_BLOCKED) {
        throw new AppError(409, ERROR_CODES.MATCH_FAILED, 'Cannot pay a vendor invoice blocked by 3-way match failure.');
      }
      const remaining = parseDecimalToScaled(vi.totalAmount.toString(), 2) - parseDecimalToScaled(vi.paidAmount.toString(), 2);
      if (amtCents > remaining) {
        throw new AppError(409, ERROR_CODES.CONFLICT, `Payment exceeds remaining balance (₹${formatScaledDecimal(remaining, 2)}).`);
      }
      vendorId = vi.vendorId;
      const newPaid = formatScaledDecimal(parseDecimalToScaled(vi.paidAmount.toString(), 2) + amtCents, 2);
      await tx.vendorInvoice.update({
        where: { id: vi.id },
        data: {
          paidAmount: new Prisma.Decimal(newPaid),
          status: amtCents === remaining ? DocumentStatus.COMPLETED : DocumentStatus.PARTIAL,
          version: { increment: 1 },
        },
      });
    }

    if (input.direction === 'INBOUND' && input.customerInvoiceId) {
      await tx.$queryRaw`SELECT id FROM "CustomerInvoice" WHERE id = ${input.customerInvoiceId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
      const ci = await tx.customerInvoice.findFirst({ where: { id: input.customerInvoiceId, organizationId } });
      if (!ci) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Customer invoice not found.');
      const remaining =
        parseDecimalToScaled(ci.totalAmount.toString(), 2) -
        parseDecimalToScaled(ci.paidAmount.toString(), 2) -
        parseDecimalToScaled(ci.creditedAmount.toString(), 2);
      if (amtCents > remaining) {
        throw new AppError(409, ERROR_CODES.CONFLICT, `Receipt exceeds remaining AR balance (₹${formatScaledDecimal(remaining, 2)}).`);
      }
      customerId = ci.customerId;
      const newPaid = formatScaledDecimal(parseDecimalToScaled(ci.paidAmount.toString(), 2) + amtCents, 2);
      await tx.customerInvoice.update({
        where: { id: ci.id },
        data: {
          paidAmount: new Prisma.Decimal(newPaid),
          status: amtCents === remaining ? DocumentStatus.COMPLETED : DocumentStatus.PARTIAL,
          version: { increment: 1 },
        },
      });
    }

    const payment = await tx.payment.create({
      data: {
        organizationId,
        number: makeDocNumber('PAY'),
        direction: input.direction as PaymentDirection,
        vendorId,
        customerId,
        amount: new Prisma.Decimal(input.amount),
        currencyCode: input.currencyCode ?? 'INR',
        method: input.method,
        reference: input.reference ?? `SBX-${Date.now()}`,
        isSandbox: true,
        idempotencyKey: input.idempotencyKey ?? null,
        idempotencyFingerprint: input.idempotencyKey ? fingerprint : null,
        recordedById: actorId,
        notes: input.notes ?? 'Sandbox payment — NO real money transferred.',
        allocations: {
          create: [
            ...(input.vendorInvoiceId ? [{ vendorInvoiceId: input.vendorInvoiceId, amount: new Prisma.Decimal(input.amount) }] : []),
            ...(input.customerInvoiceId ? [{ customerInvoiceId: input.customerInvoiceId, amount: new Prisma.Decimal(input.amount) }] : []),
          ],
        },
      },
      include: { allocations: true },
    });

    const journalLines =
      input.direction === 'OUTBOUND'
        ? [
            { accountCode: '2000', debit: input.amount, credit: '0.00', description: `Settle AP (${payment.number})` },
            { accountCode: '1000', debit: '0.00', credit: input.amount, description: `Sandbox Bank Outflow (${payment.number})` },
          ]
        : [
            { accountCode: '1000', debit: input.amount, credit: '0.00', description: `Sandbox Bank Inflow (${payment.number})` },
            { accountCode: '1200', debit: '0.00', credit: input.amount, description: `Settle AR (${payment.number})` },
          ];

    const journal = await createBalancedJournalInTx(tx, {
      organizationId,
      actorId,
      actorRole,
      description: `Sandbox ${input.direction.toLowerCase()} payment ${payment.number}`,
      sourceType: 'PAYMENT',
      sourceId: payment.id,
      postImmediately: true,
      lines: journalLines,
    });

    await tx.payment.update({ where: { id: payment.id }, data: { journalEntryId: journal.id } });
    await tx.integrationEvent.create({
      data: {
        organizationId,
        adapter: 'sandbox_payment',
        direction: input.direction,
        status: 'SETTLED',
        reference: payment.number,
        isSandbox: true,
        payload: { amount: input.amount, method: input.method, disclaimer: 'Simulated sandbox transaction' },
      },
    });

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'SANDBOX_PAYMENT_RECORDED',
      entityType: 'PAYMENT',
      entityId: payment.id,
      afterState: { number: payment.number, direction: input.direction, amount: input.amount, journalNumber: journal.number },
    });

    return { payment: { ...payment, journalEntryId: journal.id }, journal, replayed: false };
  });
}
