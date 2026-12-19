import crypto from 'node:crypto';
import { Router } from 'express';
import { prisma, Prisma, DocumentStatus, ApprovalStatus, PeriodStatus, StockMovementType, AgentRunStatus, OutboxStatus } from '@enterprisex/database';
import {
  ERROR_CODES,
  PaginationQuerySchema,
  CreateVendorSchema,
  CreateCustomerSchema,
  CreateProductSchema,
  InventoryAdjustmentSchema,
  WarehouseTransferSchema,
  CreatePurchaseRequisitionSchema,
  CreatePurchaseOrderSchema,
  CreateGoodsReceiptSchema,
  CreateVendorInvoiceSchema,
  CreateSalesQuotationSchema,
  CreateSalesOrderSchema,
  CreateShipmentSchema,
  CreateCreditNoteSchema,
  CreateJournalEntrySchema,
  RecordPaymentSchema,
  ApprovalDecisionSchema,
  AiChatRequestSchema,
  AiFeedbackSchema,
  AgentProposalRequestSchema,
  addMoney,
  multiplyQtyPrice,
  percentOfMoney,
  parseDecimalToScaled,
  formatScaledDecimal,
} from '@enterprisex/shared';
import { asyncHandler, AppError } from '../lib/errors.js';
import { authenticate, requirePermission, verifyCsrf } from '../middleware/auth.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { writeAuditLog, createNotification, enqueueOutboxEvent } from '../lib/audit.js';
import { sanitizeCsvCell, verifyWebhookSignature } from '../lib/security.js';
import { biAiClient, financeEngineClient } from '../lib/serviceClients.js';
import {
  createBalancedJournalInTx,
  postDraftJournal,
  reversePostedJournal,
  computeFinancialReports,
  makeDocNumber,
} from '../modules/accounting/accounting.service.js';
import {
  createPurchaseOrder,
  submitPurchaseOrderForApproval,
  postGoodsReceipt,
  createVendorInvoiceWithThreeWayMatch,
  recordSandboxPayment,
} from '../modules/procurement/p2p.service.js';
import {
  createSalesOrder,
  reserveStockForSalesOrder,
  shipSalesOrderAndPostCogs,
  createCustomerInvoiceFromSO,
  createCreditNote,
} from '../modules/sales/o2c.service.js';
import { env } from '../config/env.js';

export const erpRouter = Router();

// Public HMAC-signed sandbox webhook receiver (no JWT, verified via HMAC-SHA256)
erpRouter.post(
  '/webhooks/sandbox',
  asyncHandler(async (req, res) => {
    const rawBody = (req as typeof req & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
    const sig = req.headers['x-enterprisex-signature'] as string | undefined;
    const valid = verifyWebhookSignature(rawBody, sig);
    if (!valid) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid webhook HMAC signature.');
    }

    const orgSlug = (req.body?.organizationSlug as string | undefined) || 'meridian-industrial';
    const org = await prisma.organization.findUnique({ where: { slug: orgSlug } });
    if (!org) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Target organization not found.');

    const eventId = String(req.body?.eventId || crypto.randomUUID());
    const eventType = String(req.body?.eventType || 'SANDBOX_EVENT');

    const existing = await prisma.webhookEvent.findUnique({
      where: { organizationId_provider_eventId: { organizationId: org.id, provider: 'sandbox', eventId } },
    });
    if (existing) {
      res.json({ success: true, data: { event: existing, duplicate: true } });
      return;
    }

    const saved = await prisma.webhookEvent.create({
      data: {
        organizationId: org.id,
        provider: 'sandbox',
        eventId,
        eventType,
        signature: sig ?? null,
        signatureValid: true,
        payload: req.body as Prisma.InputJsonValue,
        status: 'PROCESSED',
        attempts: 1,
        processedAt: new Date(),
      },
    });
    res.status(201).json({ success: true, data: { event: saved, duplicate: false } });
  })
);

// Everything below requires authentication + CSRF (for cookie auth) + idempotency
erpRouter.use(authenticate, verifyCsrf, idempotencyMiddleware);

// ============================================================
// ORGANIZATION CONTEXT & DASHBOARD SUMMARY
// ============================================================
erpRouter.get(
  '/org/context',
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const [organization, branches, departments, warehouses, currencies, taxRules] = await Promise.all([
      prisma.organization.findUnique({ where: { id: orgId } }),
      prisma.branch.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: { code: 'asc' } }),
      prisma.department.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: { code: 'asc' } }),
      prisma.warehouse.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: { code: 'asc' } }),
      prisma.currency.findMany({ where: { isActive: true } }),
      prisma.taxRule.findMany({ where: { organizationId: orgId, isActive: true } }),
    ]);
    res.json({ success: true, data: { organization, branches, departments, warehouses, currencies, taxRules } });
  })
);

erpRouter.get(
  '/dashboard/summary',
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const [
      vendorCount,
      customerCount,
      productCount,
      poAgg,
      soAgg,
      pendingApprovals,
      balances,
      budgets,
      reports,
      recentAudit,
      unreadNotifications,
    ] = await Promise.all([
      prisma.vendor.count({ where: { organizationId: orgId, isActive: true } }),
      prisma.customer.count({ where: { organizationId: orgId, isActive: true } }),
      prisma.product.count({ where: { organizationId: orgId, isActive: true } }),
      prisma.purchaseOrder.groupBy({ by: ['status'], where: { organizationId: orgId }, _count: { _all: true }, _sum: { totalAmount: true } }),
      prisma.salesOrder.groupBy({ by: ['status'], where: { organizationId: orgId }, _count: { _all: true }, _sum: { totalAmount: true } }),
      prisma.approvalRequest.count({ where: { organizationId: orgId, status: ApprovalStatus.PENDING } }),
      prisma.inventoryBalance.findMany({ where: { organizationId: orgId }, include: { product: { select: { reorderPoint: true, sku: true, name: true } } } }),
      prisma.budget.findMany({ where: { organizationId: orgId }, include: { department: { select: { name: true, code: true } } } }),
      computeFinancialReports(orgId),
      prisma.auditLog.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 8, include: { actor: { select: { fullName: true } } } }),
      prisma.notification.count({ where: { userId: req.auth!.userId, isRead: false } }),
    ]);

    let invTotalCents = 0n;
    let lowStockCount = 0;
    for (const b of balances) {
      invTotalCents += parseDecimalToScaled(b.totalValue.toString(), 2);
      if (b.quantityOnHand.lte(b.product.reorderPoint)) lowStockCount += 1;
    }

    const totalBudgetAlloc = budgets.reduce((s, b) => addMoney(s, b.allocated.toString()), '0.00');
    const totalBudgetSpent = budgets.reduce((s, b) => addMoney(s, b.spent.toString()), '0.00');

    const poTotalCount = poAgg.reduce((s, r) => s + r._count._all, 0);
    const poCompletedCount = poAgg.filter((r) => r.status === 'COMPLETED').reduce((s, r) => s + r._count._all, 0);
    const poPendingCount = poAgg.filter((r) => r.status === 'PENDING_APPROVAL').reduce((s, r) => s + r._count._all, 0);

    const openVendorInvs = await prisma.vendorInvoice.findMany({
      where: { organizationId: orgId, status: { not: DocumentStatus.COMPLETED } },
      select: { totalAmount: true, paidAmount: true },
    });
    const apOpen = openVendorInvs.reduce(
      (s, inv) => s + (parseDecimalToScaled(inv.totalAmount.toString(), 2) - parseDecimalToScaled(inv.paidAmount.toString(), 2)),
      0n
    );

    const openCustInvs = await prisma.customerInvoice.findMany({
      where: { organizationId: orgId, status: { not: DocumentStatus.COMPLETED } },
      select: { totalAmount: true, paidAmount: true, creditedAmount: true },
    });
    const arOpen = openCustInvs.reduce(
      (s, inv) =>
        s +
        (parseDecimalToScaled(inv.totalAmount.toString(), 2) -
          parseDecimalToScaled(inv.paidAmount.toString(), 2) -
          parseDecimalToScaled(inv.creditedAmount.toString(), 2)),
      0n
    );

    res.json({
      success: true,
      data: {
        counts: {
          vendors: vendorCount,
          customers: customerCount,
          products: productCount,
          lowStockAlerts: lowStockCount,
          pendingApprovals,
          pendingPOs: poPendingCount,
          unreadNotifications,
        },
        financials: {
          revenue: reports.profitAndLoss.revenue,
          cogs: reports.profitAndLoss.cogs,
          grossProfit: reports.profitAndLoss.grossProfit,
          operatingExpenses: reports.profitAndLoss.operatingExpenses,
          netIncome: reports.profitAndLoss.netIncome,
          inventoryValue: formatScaledDecimal(invTotalCents, 2),
          apOpen: formatScaledDecimal(apOpen, 2),
          arOpen: formatScaledDecimal(arOpen, 2),
          trialBalanceBalanced: reports.trialBalance.balanced,
          balanceSheetBalanced: reports.balanceSheet.balanced,
        },
        procurement: {
          totalOrders: poTotalCount,
          completedOrders: poCompletedCount,
          byStatus: poAgg,
        },
        sales: {
          byStatus: soAgg,
        },
        budgets: {
          allocated: totalBudgetAlloc,
          spent: totalBudgetSpent,
          departments: budgets,
        },
        recentAudit,
      },
    });
  })
);

// Notifications
erpRouter.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const items = await prisma.notification.findMany({
      where: { organizationId: req.auth!.organizationId, userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/notifications/:id/read',
  asyncHandler(async (req, res) => {
    const updated = await prisma.notification.updateMany({
      where: { id: String(req.params.id), userId: req.auth!.userId, organizationId: req.auth!.organizationId },
      data: { isRead: true, readAt: new Date() },
    });
    res.json({ success: true, data: { updated: updated.count } });
  })
);

// Global search (tenant scoped)
erpRouter.get(
  '/search',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const orgId = req.auth!.organizationId;
    if (!q || q.length < 2) {
      res.json({ success: true, data: { vendors: [], customers: [], products: [], purchaseOrders: [], salesOrders: [] } });
      return;
    }
    const [vendors, customers, products, purchaseOrders, salesOrders] = await Promise.all([
      prisma.vendor.findMany({ where: { organizationId: orgId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] }, take: 5 }),
      prisma.customer.findMany({ where: { organizationId: orgId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] }, take: 5 }),
      prisma.product.findMany({ where: { organizationId: orgId, OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }] }, take: 5 }),
      prisma.purchaseOrder.findMany({ where: { organizationId: orgId, number: { contains: q, mode: 'insensitive' } }, take: 5 }),
      prisma.salesOrder.findMany({ where: { organizationId: orgId, number: { contains: q, mode: 'insensitive' } }, take: 5 }),
    ]);
    res.json({ success: true, data: { vendors, customers, products, purchaseOrders, salesOrders } });
  })
);

// ============================================================
// VENDORS & CUSTOMERS
// ============================================================
erpRouter.get(
  '/vendors',
  requirePermission('vendor:read'),
  asyncHandler(async (req, res) => {
    const { page, pageSize, search } = PaginationQuerySchema.parse(req.query);
    const where: Prisma.VendorWhereInput = {
      organizationId: req.auth!.organizationId,
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { code: { contains: search, mode: 'insensitive' } }, { category: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.vendor.findMany({
        where,
        include: { contacts: true, _count: { select: { purchaseOrders: true, vendorInvoices: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.vendor.count({ where }),
    ]);
    res.json({ success: true, data: items, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  })
);

erpRouter.post(
  '/vendors',
  requirePermission('vendor:write'),
  asyncHandler(async (req, res) => {
    const input = CreateVendorSchema.parse(req.body);
    const vendor = await prisma.vendor.create({
      data: {
        organizationId: req.auth!.organizationId,
        ...input,
        rating: new Prisma.Decimal(input.rating.toFixed(2)),
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.auth!.organizationId,
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'VENDOR_CREATED',
      entityType: 'VENDOR',
      entityId: vendor.id,
      afterState: { code: vendor.code, name: vendor.name },
    });
    res.status(201).json({ success: true, data: vendor });
  })
);

erpRouter.get(
  '/customers',
  requirePermission('customer:read'),
  asyncHandler(async (req, res) => {
    const { page, pageSize, search } = PaginationQuerySchema.parse(req.query);
    const where: Prisma.CustomerWhereInput = {
      organizationId: req.auth!.organizationId,
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { code: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        include: { _count: { select: { salesOrders: true, customerInvoices: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.customer.count({ where }),
    ]);
    res.json({ success: true, data: items, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  })
);

erpRouter.post(
  '/customers',
  requirePermission('customer:write'),
  asyncHandler(async (req, res) => {
    const input = CreateCustomerSchema.parse(req.body);
    const customer = await prisma.customer.create({
      data: {
        organizationId: req.auth!.organizationId,
        ...input,
        creditLimit: new Prisma.Decimal(input.creditLimit),
      },
    });
    res.status(201).json({ success: true, data: customer });
  })
);

// ============================================================
// PRODUCTS & INVENTORY
// ============================================================
erpRouter.get(
  '/products',
  requirePermission('product:read'),
  asyncHandler(async (req, res) => {
    const { page, pageSize, search } = PaginationQuerySchema.parse(req.query);
    const where: Prisma.ProductWhereInput = {
      organizationId: req.auth!.organizationId,
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { sku: { contains: search, mode: 'insensitive' } }, { category: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: { uom: true, inventoryBalances: { include: { warehouse: { select: { code: true, name: true } } } } },
        orderBy: { sku: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.product.count({ where }),
    ]);
    res.json({ success: true, data: items, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  })
);

erpRouter.post(
  '/products',
  requirePermission('product:write'),
  asyncHandler(async (req, res) => {
    const input = CreateProductSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const uom = await prisma.unitOfMeasure.upsert({
      where: { organizationId_code: { organizationId: orgId, code: input.uomCode } },
      update: {},
      create: { organizationId: orgId, code: input.uomCode, name: input.uomCode },
    });
    const product = await prisma.product.create({
      data: {
        organizationId: orgId,
        sku: input.sku,
        name: input.name,
        description: input.description ?? null,
        category: input.category,
        uomId: uom.id,
        unitPrice: new Prisma.Decimal(input.unitPrice),
        standardCost: new Prisma.Decimal(input.standardCost),
        reorderPoint: new Prisma.Decimal(input.reorderPoint),
        reorderQty: new Prisma.Decimal(input.reorderQty),
        taxRatePercent: new Prisma.Decimal(input.taxRatePercent),
      },
    });
    res.status(201).json({ success: true, data: product });
  })
);

erpRouter.get(
  '/inventory/balances',
  requirePermission('inventory:read'),
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const warehouseId = req.query.warehouseId ? String(req.query.warehouseId) : undefined;
    const lowStockOnly = req.query.lowStockOnly === 'true';

    const items = await prisma.inventoryBalance.findMany({
      where: { organizationId: orgId, ...(warehouseId ? { warehouseId } : {}) },
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        product: { select: { id: true, sku: true, name: true, category: true, reorderPoint: true, reorderQty: true, standardCost: true } },
      },
      orderBy: [{ warehouse: { code: 'asc' } }, { product: { sku: 'asc' } }],
      take: 300,
    });
    const filtered = lowStockOnly ? items.filter((b) => b.quantityOnHand.lte(b.product.reorderPoint)) : items;
    res.json({ success: true, data: filtered });
  })
);

erpRouter.get(
  '/inventory/movements',
  requirePermission('inventory:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.stockMovement.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { warehouse: { select: { code: true, name: true } }, product: { select: { sku: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/inventory/transfers',
  requirePermission('inventory:transfer'),
  asyncHandler(async (req, res) => {
    const input = WarehouseTransferSchema.parse(req.body);
    const orgId = req.auth!.organizationId;

    const result = await prisma.$transaction(async (tx) => {
      const fromRows = await tx.$queryRaw<Array<{ id: string; quantityOnHand: Prisma.Decimal; quantityReserved: Prisma.Decimal; avgUnitCost: Prisma.Decimal }>>`
        SELECT id, "quantityOnHand", "quantityReserved", "avgUnitCost"
        FROM "InventoryBalance"
        WHERE "organizationId" = ${orgId}::uuid AND "warehouseId" = ${input.fromWarehouseId}::uuid AND "productId" = ${input.productId}::uuid
        FOR UPDATE
      `;
      const fromBal = fromRows[0];
      const qtyScaled = parseDecimalToScaled(input.quantity, 4);
      const avail = fromBal ? parseDecimalToScaled(fromBal.quantityOnHand.toString(), 4) - parseDecimalToScaled(fromBal.quantityReserved.toString(), 4) : 0n;
      if (!fromBal || avail < qtyScaled) {
        throw new AppError(409, ERROR_CODES.INSUFFICIENT_STOCK, 'Insufficient available stock in source warehouse.');
      }

      const unitCost = fromBal.avgUnitCost.toString();
      const moveVal = multiplyQtyPrice(input.quantity, unitCost);
      const newFromQty = formatScaledDecimal(parseDecimalToScaled(fromBal.quantityOnHand.toString(), 4) - qtyScaled, 4);

      await tx.inventoryBalance.update({
        where: { id: fromBal.id },
        data: { quantityOnHand: new Prisma.Decimal(newFromQty), totalValue: new Prisma.Decimal(multiplyQtyPrice(newFromQty, unitCost)), version: { increment: 1 } },
      });

      const toBal = await tx.inventoryBalance.findUnique({
        where: { organizationId_warehouseId_productId: { organizationId: orgId, warehouseId: input.toWarehouseId, productId: input.productId } },
      });
      const newToQty = formatScaledDecimal((toBal ? parseDecimalToScaled(toBal.quantityOnHand.toString(), 4) : 0n) + qtyScaled, 4);
      const ref = makeDocNumber('TRF');

      if (toBal) {
        await tx.inventoryBalance.update({
          where: { id: toBal.id },
          data: { quantityOnHand: new Prisma.Decimal(newToQty), totalValue: new Prisma.Decimal(multiplyQtyPrice(newToQty, toBal.avgUnitCost.toString())), version: { increment: 1 } },
        });
      } else {
        await tx.inventoryBalance.create({
          data: {
            organizationId: orgId,
            warehouseId: input.toWarehouseId,
            productId: input.productId,
            quantityOnHand: new Prisma.Decimal(newToQty),
            quantityReserved: new Prisma.Decimal('0'),
            avgUnitCost: fromBal.avgUnitCost,
            totalValue: new Prisma.Decimal(moveVal),
          },
        });
      }

      await tx.stockMovement.createMany({
        data: [
          {
            organizationId: orgId,
            warehouseId: input.fromWarehouseId,
            productId: input.productId,
            movementType: StockMovementType.TRANSFER_OUT,
            quantityDelta: new Prisma.Decimal(`-${input.quantity}`),
            unitCost: fromBal.avgUnitCost,
            totalCost: new Prisma.Decimal(moveVal),
            balanceAfter: new Prisma.Decimal(newFromQty),
            referenceType: 'TRANSFER',
            referenceId: ref,
            notes: input.notes ?? null,
            createdById: req.auth!.userId,
          },
          {
            organizationId: orgId,
            warehouseId: input.toWarehouseId,
            productId: input.productId,
            movementType: StockMovementType.TRANSFER_IN,
            quantityDelta: new Prisma.Decimal(input.quantity),
            unitCost: fromBal.avgUnitCost,
            totalCost: new Prisma.Decimal(moveVal),
            balanceAfter: new Prisma.Decimal(newToQty),
            referenceType: 'TRANSFER',
            referenceId: ref,
            notes: input.notes ?? null,
            createdById: req.auth!.userId,
          },
        ],
      });

      return { reference: ref, quantity: input.quantity, fromBalance: newFromQty, toBalance: newToQty };
    });

    res.status(201).json({ success: true, data: result });
  })
);

erpRouter.post(
  '/inventory/adjustments',
  requirePermission('inventory:adjust'),
  asyncHandler(async (req, res) => {
    const input = InventoryAdjustmentSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const product = await prisma.product.findFirst({ where: { id: input.productId, organizationId: orgId } });
    if (!product) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Product not found.');

    const estCost = input.unitCost ?? product.standardCost.toString();
    const absDelta = input.quantityDelta.startsWith('-') ? input.quantityDelta.slice(1) : input.quantityDelta;
    const estValue = multiplyQtyPrice(absDelta, estCost);

    const approval = await prisma.approvalRequest.create({
      data: {
        organizationId: orgId,
        entityType: 'INVENTORY_ADJUSTMENT',
        entityId: JSON.stringify({ ...input, unitCost: estCost }),
        entityNumber: makeDocNumber('ADJ'),
        requestedById: req.auth!.userId,
        amount: new Prisma.Decimal(estValue),
        summary: `Inventory adjustment ${input.quantityDelta} × ${product.sku}: ${input.reason}`,
        status: ApprovalStatus.PENDING,
        requiredRole: 'DEPARTMENT_MANAGER',
      },
    });
    res.status(201).json({ success: true, data: { approval, message: 'Adjustment submitted for Department Manager approval.' } });
  })
);

// ============================================================
// PROCUREMENT (P2P)
// ============================================================
erpRouter.get(
  '/purchase-requisitions',
  requirePermission('requisition:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.purchaseRequisition.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { department: true, warehouse: true, requestedBy: { select: { fullName: true } }, lines: { include: { product: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/purchase-requisitions',
  requirePermission('requisition:write'),
  asyncHandler(async (req, res) => {
    const input = CreatePurchaseRequisitionSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    let total = '0.00';
    const linesData = [];
    for (const l of input.lines) {
      const sub = multiplyQtyPrice(l.quantity, l.unitPrice);
      const tax = percentOfMoney(sub, l.taxRatePercent);
      const gross = addMoney(sub, tax);
      total = addMoney(total, gross);
      linesData.push({
        productId: l.productId,
        description: l.description ?? null,
        quantity: new Prisma.Decimal(l.quantity),
        unitPrice: new Prisma.Decimal(l.unitPrice),
        taxAmount: new Prisma.Decimal(tax),
        lineTotal: new Prisma.Decimal(gross),
      });
    }
    const pr = await prisma.purchaseRequisition.create({
      data: {
        organizationId: orgId,
        number: makeDocNumber('PR'),
        departmentId: input.departmentId,
        branchId: input.branchId ?? null,
        warehouseId: input.warehouseId ?? null,
        requestedById: req.auth!.userId,
        status: DocumentStatus.DRAFT,
        totalAmount: new Prisma.Decimal(total),
        justification: input.justification,
        neededBy: input.neededBy ? new Date(input.neededBy) : null,
        lines: { create: linesData },
      },
      include: { lines: true, department: true },
    });
    res.status(201).json({ success: true, data: pr });
  })
);

erpRouter.get(
  '/purchase-orders',
  requirePermission('po:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.purchaseOrder.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        vendor: { select: { id: true, code: true, name: true } },
        department: { select: { code: true, name: true } },
        warehouse: { select: { code: true, name: true } },
        lines: { include: { product: { select: { sku: true, name: true } } } },
        goodsReceipts: { select: { id: true, number: true, totalCost: true, receivedAt: true } },
        vendorInvoices: { select: { id: true, invoiceNumber: true, matchStatus: true, totalAmount: true, paidAmount: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/purchase-orders',
  requirePermission('po:write'),
  asyncHandler(async (req, res) => {
    const input = CreatePurchaseOrderSchema.parse(req.body);
    const po = await createPurchaseOrder(req.auth!.organizationId, req.auth!.userId, req.auth!.role, input);
    res.status(201).json({ success: true, data: po });
  })
);

erpRouter.post(
  '/purchase-orders/:id/submit',
  requirePermission('po:submit'),
  asyncHandler(async (req, res) => {
    const result = await submitPurchaseOrderForApproval(req.auth!.organizationId, String(req.params.id), req.auth!.userId, req.auth!.role);
    res.json({ success: true, data: result });
  })
);

erpRouter.get(
  '/goods-receipts',
  requirePermission('goods_receipt:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.goodsReceipt.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { purchaseOrder: { select: { number: true, vendor: { select: { name: true } } } }, warehouse: { select: { code: true, name: true } }, lines: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/goods-receipts',
  requirePermission('goods_receipt:post'),
  asyncHandler(async (req, res) => {
    const input = CreateGoodsReceiptSchema.parse(req.body);
    const key = (req.headers['idempotency-key'] as string | undefined) ?? undefined;
    const result = await postGoodsReceipt(req.auth!.organizationId, req.auth!.userId, req.auth!.role, {
      ...input,
      idempotencyKey: key,
    });
    res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
  })
);

erpRouter.get(
  '/vendor-invoices',
  requirePermission('vendor_invoice:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.vendorInvoice.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { vendor: { select: { code: true, name: true } }, purchaseOrder: { select: { number: true } }, matches: { orderBy: { matchedAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/vendor-invoices',
  requirePermission('vendor_invoice:write'),
  asyncHandler(async (req, res) => {
    const input = CreateVendorInvoiceSchema.parse(req.body);
    const key = (req.headers['idempotency-key'] as string | undefined) ?? undefined;
    const result = await createVendorInvoiceWithThreeWayMatch(req.auth!.organizationId, req.auth!.userId, req.auth!.role, {
      ...input,
      idempotencyKey: key,
    });
    res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
  })
);

// ============================================================
// SALES (ORDER-TO-CASH)
// ============================================================
erpRouter.get(
  '/sales-quotations',
  requirePermission('quote:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.salesQuotation.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { customer: { select: { name: true, code: true } }, lines: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/sales-quotations',
  requirePermission('quote:write'),
  asyncHandler(async (req, res) => {
    const input = CreateSalesQuotationSchema.parse(req.body);
    let subtotal = '0.00';
    let taxTotal = '0.00';
    const linesData = input.lines.map((l) => {
      const sub = multiplyQtyPrice(l.quantity, l.unitPrice);
      const tax = percentOfMoney(sub, l.taxRatePercent);
      subtotal = addMoney(subtotal, sub);
      taxTotal = addMoney(taxTotal, tax);
      return {
        productId: l.productId,
        description: l.description ?? null,
        quantity: new Prisma.Decimal(l.quantity),
        unitPrice: new Prisma.Decimal(l.unitPrice),
        taxRatePercent: new Prisma.Decimal(l.taxRatePercent),
        taxAmount: new Prisma.Decimal(tax),
        lineTotal: new Prisma.Decimal(sub),
      };
    });
    const quote = await prisma.salesQuotation.create({
      data: {
        organizationId: req.auth!.organizationId,
        number: makeDocNumber('QT'),
        customerId: input.customerId,
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        createdById: req.auth!.userId,
        subtotal: new Prisma.Decimal(subtotal),
        taxTotal: new Prisma.Decimal(taxTotal),
        totalAmount: new Prisma.Decimal(addMoney(subtotal, taxTotal)),
        validUntil: input.validUntil ? new Date(input.validUntil) : new Date(Date.now() + 14 * 86400000),
        notes: input.notes ?? null,
        lines: { create: linesData },
      },
      include: { lines: true, customer: true },
    });
    res.status(201).json({ success: true, data: quote });
  })
);

erpRouter.get(
  '/sales-orders',
  requirePermission('so:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.salesOrder.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        customer: { select: { code: true, name: true } },
        warehouse: { select: { code: true, name: true } },
        lines: { include: { product: { select: { sku: true, name: true } } } },
        reservations: { where: { status: 'ACTIVE' } },
        shipments: { select: { id: true, number: true, totalCogs: true, shippedAt: true } },
        customerInvoices: { select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/sales-orders',
  requirePermission('so:write'),
  asyncHandler(async (req, res) => {
    const input = CreateSalesOrderSchema.parse(req.body);
    const so = await createSalesOrder(req.auth!.organizationId, req.auth!.userId, req.auth!.role, input);
    res.status(201).json({ success: true, data: so });
  })
);

erpRouter.post(
  '/sales-orders/:id/reserve',
  requirePermission('so:reserve'),
  asyncHandler(async (req, res) => {
    const resvs = await reserveStockForSalesOrder(req.auth!.organizationId, String(req.params.id), req.auth!.userId, req.auth!.role);
    res.json({ success: true, data: resvs });
  })
);

erpRouter.post(
  '/shipments',
  requirePermission('shipment:post'),
  asyncHandler(async (req, res) => {
    const input = CreateShipmentSchema.parse(req.body);
    const result = await shipSalesOrderAndPostCogs(req.auth!.organizationId, req.auth!.userId, req.auth!.role, input);
    res.status(201).json({ success: true, data: result });
  })
);

erpRouter.get(
  '/customer-invoices',
  requirePermission('customer_invoice:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.customerInvoice.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { customer: { select: { code: true, name: true } }, salesOrder: { select: { number: true } }, creditNotes: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/customer-invoices/from-so/:salesOrderId',
  requirePermission('customer_invoice:write'),
  asyncHandler(async (req, res) => {
    const result = await createCustomerInvoiceFromSO(req.auth!.organizationId, String(req.params.salesOrderId), req.auth!.userId, req.auth!.role);
    res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
  })
);

erpRouter.post(
  '/credit-notes',
  requirePermission('credit_note:write'),
  asyncHandler(async (req, res) => {
    const input = CreateCreditNoteSchema.parse(req.body);
    const result = await createCreditNote(req.auth!.organizationId, req.auth!.userId, req.auth!.role, input);
    res.status(201).json({ success: true, data: result });
  })
);

// ============================================================
// ACCOUNTING & PAYMENTS
// ============================================================
erpRouter.get(
  '/accounting/accounts',
  requirePermission('coa:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.chartOfAccount.findMany({
      where: { organizationId: req.auth!.organizationId },
      orderBy: { code: 'asc' },
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.get(
  '/accounting/periods',
  requirePermission('period:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.financialPeriod.findMany({
      where: { organizationId: req.auth!.organizationId },
      orderBy: { startDate: 'desc' },
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/accounting/periods/:id/close',
  requirePermission('period:close'),
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const period = await prisma.financialPeriod.findFirst({ where: { id: String(req.params.id), organizationId: orgId } });
    if (!period) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Financial period not found.');
    const updated = await prisma.financialPeriod.update({
      where: { id: period.id },
      data: { status: PeriodStatus.CLOSED, closedAt: new Date(), closedById: req.auth!.userId },
    });
    await writeAuditLog(prisma, {
      organizationId: orgId,
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'PERIOD_CLOSED',
      entityType: 'FINANCIAL_PERIOD',
      entityId: period.id,
      afterState: { code: period.code, status: 'CLOSED' },
    });
    res.json({ success: true, data: updated });
  })
);

erpRouter.get(
  '/accounting/journals',
  requirePermission('journal:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.journalEntry.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { period: { select: { code: true, status: true } }, lines: { include: { account: { select: { code: true, name: true, accountType: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/accounting/journals',
  requirePermission('journal:write'),
  asyncHandler(async (req, res) => {
    const input = CreateJournalEntrySchema.parse(req.body);
    const entry = await prisma.$transaction((tx) =>
      createBalancedJournalInTx(tx, {
        organizationId: req.auth!.organizationId,
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        description: input.description,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        entryDate: input.entryDate ? new Date(input.entryDate) : new Date(),
        postImmediately: input.postImmediately,
        idempotencyKey: (req.headers['idempotency-key'] as string | undefined) ?? undefined,
        lines: input.lines,
      })
    );
    res.status(201).json({ success: true, data: entry });
  })
);

erpRouter.post(
  '/accounting/journals/:id/post',
  requirePermission('journal:post'),
  asyncHandler(async (req, res) => {
    const updated = await postDraftJournal(req.auth!.organizationId, String(req.params.id), req.auth!.userId, req.auth!.role);
    res.json({ success: true, data: updated });
  })
);

erpRouter.post(
  '/accounting/journals/:id/reverse',
  requirePermission('journal:reverse'),
  asyncHandler(async (req, res) => {
    const reason = String(req.body?.reason || 'Authorized accounting reversal').slice(0, 240);
    const result = await reversePostedJournal(req.auth!.organizationId, String(req.params.id), reason, req.auth!.userId, req.auth!.role);
    res.status(201).json({ success: true, data: result });
  })
);

erpRouter.get(
  '/accounting/reports',
  requirePermission('report:financial'),
  asyncHandler(async (req, res) => {
    const reports = await computeFinancialReports(req.auth!.organizationId);
    res.json({ success: true, data: reports });
  })
);

erpRouter.get(
  '/accounting/export/trial-balance.csv',
  requirePermission('export:run'),
  asyncHandler(async (req, res) => {
    const reports = await computeFinancialReports(req.auth!.organizationId);
    const header = 'code,name,account_type,debit,credit,balance\n';
    const lines = reports.trialBalance.rows
      .map((r) => [r.code, r.name, r.accountType, r.debit, r.credit, r.balance].map((v) => `"${sanitizeCsvCell(v).replaceAll('"', '""')}"`).join(','))
      .join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="enterprisex-trial-balance.csv"');
    res.send(header + lines);
  })
);

erpRouter.get(
  '/payments',
  requirePermission('payment:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.payment.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { vendor: { select: { name: true } }, customer: { select: { name: true } }, allocations: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/payments',
  requirePermission('payment:record'),
  asyncHandler(async (req, res) => {
    const input = RecordPaymentSchema.parse(req.body);
    const key = (req.headers['idempotency-key'] as string | undefined) ?? undefined;
    const result = await recordSandboxPayment(req.auth!.organizationId, req.auth!.userId, req.auth!.role, {
      ...input,
      idempotencyKey: key,
    });
    res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
  })
);

// ============================================================
// APPROVALS (SEPARATION OF DUTIES & APPROVAL LIMITS ENFORCED)
// ============================================================
erpRouter.get(
  '/approvals',
  requirePermission('approval:read'),
  asyncHandler(async (req, res) => {
    const items = await prisma.approvalRequest.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        requestedBy: { select: { id: true, fullName: true, email: true } },
        decisions: { include: { decidedBy: { select: { fullName: true, email: true } } } },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });
    res.json({ success: true, data: items });
  })
);

erpRouter.post(
  '/approvals/:id/decide',
  requirePermission('approval:decide'),
  asyncHandler(async (req, res) => {
    const { decision, comment } = ApprovalDecisionSchema.parse(req.body);
    const auth = req.auth!;

    const result = await prisma.$transaction(async (tx) => {
      const apr = await tx.approvalRequest.findFirst({ where: { id: String(req.params.id), organizationId: auth.organizationId } });
      if (!apr) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Approval request not found.');
      if (apr.status !== ApprovalStatus.PENDING) {
        throw new AppError(409, ERROR_CODES.CONFLICT, `Approval already resolved (${apr.status}).`);
      }

      // Separation of Duties: cannot approve own request
      if (apr.requestedById === auth.userId) {
        throw new AppError(403, ERROR_CODES.SEPARATION_OF_DUTIES, 'Separation of duties violation: you cannot approve your own transaction.');
      }

      // ERP Admin can never bypass financial approvals
      if (auth.role === 'ERP_ADMIN') {
        throw new AppError(403, ERROR_CODES.SEPARATION_OF_DUTIES, 'ERP Administrators cannot bypass monetary approval controls.');
      }

      // Check monetary approval limit
      if (decision === 'APPROVED') {
        const limit = await tx.approvalLimit.findFirst({
          where: { organizationId: auth.organizationId, roleCode: auth.role, entityType: apr.entityType },
        });
        if (limit && apr.amount.gt(limit.maxAmount)) {
          throw new AppError(
            403,
            ERROR_CODES.APPROVAL_LIMIT_EXCEEDED,
            `Amount ₹${apr.amount} exceeds your role approval limit of ₹${limit.maxAmount}. Escalation required.`
          );
        }
      }

      await tx.approvalDecision.create({
        data: {
          approvalRequestId: apr.id,
          decidedById: auth.userId,
          decision: decision as ApprovalStatus,
          comment: comment ?? null,
        },
      });

      const updatedApr = await tx.approvalRequest.update({
        where: { id: apr.id },
        data: { status: decision as ApprovalStatus, resolvedAt: new Date() },
      });

      // Apply downstream entity transition
      if (apr.entityType === 'PURCHASE_ORDER') {
        await tx.purchaseOrder.update({
          where: { id: apr.entityId },
          data: {
            status: decision === 'APPROVED' ? DocumentStatus.APPROVED : DocumentStatus.REJECTED,
            approvedAt: decision === 'APPROVED' ? new Date() : null,
            approvedById: decision === 'APPROVED' ? auth.userId : null,
            version: { increment: 1 },
          },
        });
      } else if (apr.entityType === 'INVENTORY_ADJUSTMENT' && decision === 'APPROVED') {
        const payload = JSON.parse(apr.entityId) as { warehouseId: string; productId: string; quantityDelta: string; unitCost: string; reason: string };
        const bal = await tx.inventoryBalance.findUnique({
          where: { organizationId_warehouseId_productId: { organizationId: auth.organizationId, warehouseId: payload.warehouseId, productId: payload.productId } },
        });
        if (bal) {
          const nextQty = parseDecimalToScaled(bal.quantityOnHand.toString(), 4) + parseDecimalToScaled(payload.quantityDelta, 4);
          if (nextQty < 0n) throw new AppError(409, ERROR_CODES.INSUFFICIENT_STOCK, 'Adjustment would result in negative stock.');
          const nextQtyStr = formatScaledDecimal(nextQty, 4);
          await tx.inventoryBalance.update({
            where: { id: bal.id },
            data: { quantityOnHand: new Prisma.Decimal(nextQtyStr), totalValue: new Prisma.Decimal(multiplyQtyPrice(nextQtyStr, bal.avgUnitCost.toString())) },
          });
          await tx.stockMovement.create({
            data: {
              organizationId: auth.organizationId,
              warehouseId: payload.warehouseId,
              productId: payload.productId,
              movementType: payload.quantityDelta.startsWith('-') ? StockMovementType.ADJUSTMENT_OUT : StockMovementType.ADJUSTMENT_IN,
              quantityDelta: new Prisma.Decimal(payload.quantityDelta),
              unitCost: bal.avgUnitCost,
              totalCost: new Prisma.Decimal(multiplyQtyPrice(payload.quantityDelta.replace('-', ''), bal.avgUnitCost.toString())),
              balanceAfter: new Prisma.Decimal(nextQtyStr),
              referenceType: 'ADJUSTMENT',
              referenceId: apr.entityNumber ?? apr.id,
              notes: payload.reason,
              createdById: auth.userId,
            },
          });
        }
      }

      await createNotification(tx, {
        organizationId: auth.organizationId,
        userId: apr.requestedById,
        title: `Approval ${decision}`,
        message: `${apr.entityNumber ?? apr.entityType} was ${decision.toLowerCase()} by ${auth.fullName}.`,
        severity: decision === 'APPROVED' ? 'SUCCESS' : 'WARNING',
      });

      await writeAuditLog(tx, {
        organizationId: auth.organizationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: `APPROVAL_${decision}`,
        entityType: apr.entityType,
        entityId: apr.entityId,
        afterState: { approvalId: apr.id, decision, comment },
      });

      return updatedApr;
    });

    res.json({ success: true, data: result });
  })
);

// ============================================================
// ANALYTICS / BI
// ============================================================
erpRouter.get(
  '/analytics/overview',
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const [reports, vendors, vendorInvs, custInvs, budgets] = await Promise.all([
      computeFinancialReports(orgId),
      prisma.vendor.findMany({ where: { organizationId: orgId }, take: 15, orderBy: { rating: 'desc' } }),
      prisma.vendorInvoice.findMany({ where: { organizationId: orgId }, select: { totalAmount: true, paidAmount: true, dueDate: true } }),
      prisma.customerInvoice.findMany({ where: { organizationId: orgId }, select: { totalAmount: true, paidAmount: true, creditedAmount: true, dueDate: true } }),
      prisma.budget.findMany({ where: { organizationId: orgId }, include: { department: { select: { name: true, code: true } } } }),
    ]);

    const now = Date.now();
    const apInvoices = vendorInvs.map((v) => ({
      total_amount: v.totalAmount.toString(),
      paid_amount: v.paidAmount.toString(),
      credited_amount: '0',
      days_overdue: Math.max(0, Math.floor((now - v.dueDate.getTime()) / 86400000)),
    }));
    const arInvoices = custInvs.map((c) => ({
      total_amount: c.totalAmount.toString(),
      paid_amount: c.paidAmount.toString(),
      credited_amount: c.creditedAmount.toString(),
      days_overdue: Math.max(0, Math.floor((now - c.dueDate.getTime()) / 86400000)),
    }));

    let apAging: Record<string, unknown> = { fallback: true };
    let arAging: Record<string, unknown> = { fallback: true };
    let supplierScorecard: Array<Record<string, unknown>> = [];

    try {
      [apAging, arAging] = await Promise.all([biAiClient.computeAging(apInvoices), biAiClient.computeAging(arInvoices)]);
      const sc = await biAiClient.computeSuppliers(
        vendors.map((v) => ({ id: v.id, name: v.name, rating: v.rating.toString(), on_time_delivery: v.onTimeDelivery.toString(), match_accuracy: '96.5' }))
      );
      supplierScorecard = sc.suppliers;
    } catch {
      supplierScorecard = vendors.map((v) => ({ vendor_id: v.id, name: v.name, rating: v.rating.toString(), on_time_delivery: v.onTimeDelivery.toString() }));
    }

    res.json({
      success: true,
      data: {
        reports,
        apAging,
        arAging,
        supplierScorecard,
        budgetVsActual: budgets.map((b) => ({
          department: b.department.name,
          code: b.department.code,
          allocated: b.allocated.toString(),
          committed: b.committed.toString(),
          spent: b.spent.toString(),
        })),
      },
    });
  })
);

// ============================================================
// AI ASSISTANT, PERSISTENT RAG & BOUNDED PR AGENT
// ============================================================
erpRouter.post(
  '/ai/chat',
  requirePermission('ai:use'),
  asyncHandler(async (req, res) => {
    const input = AiChatRequestSchema.parse(req.body);
    const auth = req.auth!;

    const flag = await prisma.featureFlag.findFirst({ where: { organizationId: auth.organizationId, key: 'ai_assistant_enabled' } });
    if (!env.aiEnabled || (flag && !flag.enabled)) {
      throw new AppError(503, ERROR_CODES.AI_DISABLED, 'AI Assistant is currently disabled by administrator kill switch. Core ERP remains fully operational.');
    }

    const priorConversation = input.conversationId
      ? await prisma.aIConversation.findFirst({
          where: { id: input.conversationId, organizationId: auth.organizationId, userId: auth.userId },
        })
      : null;
    if (input.conversationId && !priorConversation) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Conversation not found.');

    const cancellation = new AbortController();
    res.once('close', () => cancellation.abort());
    if (res.destroyed) return;

    const [docs, balances, pendingPOs, reports] = await Promise.all([
      prisma.knowledgeDocument.findMany({
        where: {
          organizationId: auth.organizationId, isRevoked: false, deletedAt: null,
          AND: [
            { OR: [{ allowedRoles: { isEmpty: true } }, { allowedRoles: { has: auth.role } }] },
            { OR: [{ departmentId: null }, { departmentId: auth.departmentId }] },
          ],
        },
        include: { chunks: { include: { embedding: true }, take: 2 } },
        take: 25,
      }),
      auth.permissions.includes('inventory:read') ? prisma.inventoryBalance.findMany({
        where: {
          organizationId: auth.organizationId,
          ...(auth.branchId ? { warehouse: { branchId: auth.branchId } } : {}),
          ...(auth.allowedWarehouseIds.length ? { warehouseId: { in: auth.allowedWarehouseIds } } : {}),
        },
        include: { product: { select: { reorderPoint: true } } },
      }) : null,
      auth.permissions.includes('po:read') ? prisma.purchaseOrder.count({
        where: {
          organizationId: auth.organizationId, status: DocumentStatus.PENDING_APPROVAL,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
          ...(auth.departmentId ? { departmentId: auth.departmentId } : {}),
          ...(auth.allowedWarehouseIds.length ? { warehouseId: { in: auth.allowedWarehouseIds } } : {}),
        },
      }) : null,
      auth.permissions.includes('report:financial') ? computeFinancialReports(auth.organizationId) : null,
    ]);

    if (cancellation.signal.aborted) return;
    const lowStockCount = balances?.filter((b) => b.quantityOnHand.lte(b.product.reorderPoint)).length;
    const invValue = balances?.reduce((s, b) => addMoney(s, b.totalValue.toString()), '0.00');

    const flatDocs = docs.flatMap((d) =>
      d.chunks.map((c) => ({
        id: d.id,
        organization_id: d.organizationId,
        title: d.title,
        source: d.source,
        category: d.category,
        allowed_roles: d.allowedRoles,
        department_id: d.departmentId,
        is_revoked: d.isRevoked,
        deleted_at: d.deletedAt ? d.deletedAt.toISOString() : null,
        content: c.content,
        vector: c.embedding?.vector ?? null,
      }))
    );

    const context = {
      ...(lowStockCount === undefined ? {} : { low_stock_count: lowStockCount, inventory_value: invValue }),
      ...(pendingPOs === null ? {} : { pending_po_count: pendingPOs }),
      ...(reports ? { revenue: reports.profitAndLoss.revenue } : {}),
    };

    let replyData: {
      reply: string;
      language: string;
      provider: string;
      model: string;
      prompt_version: string;
      is_mock: boolean;
      degraded: boolean;
      citations: Array<Record<string, unknown>>;
      token_estimate: number;
      latency_ms: number;
    };

    try {
      replyData = await biAiClient.chat({
        message: input.message,
        organization_id: auth.organizationId,
        role_code: auth.role,
        department_id: auth.departmentId,
        language: input.language,
        documents: flatDocs,
        context,
      }, cancellation.signal);
    } catch {
      if (cancellation.signal.aborted) return;
      replyData = {
        reply: 'The AI service is temporarily unavailable. You can still use your ERP workspace and reports.',
        language: 'en',
        provider: 'api-local-fallback',
        model: 'deterministic-fallback',
        prompt_version: 'v1.0.0',
        is_mock: true,
        degraded: true,
        citations: [],
        token_estimate: 25,
        latency_ms: 1,
      };
    }

    if (cancellation.signal.aborted) return;
    const { conversation, assistantMsg } = await prisma.$transaction(async (tx) => {
      const conversation = priorConversation ?? await tx.aIConversation.create({
          data: {
            organizationId: auth.organizationId,
            userId: auth.userId,
            title: input.message.slice(0, 60),
            language: replyData.language,
          },
        });

    await tx.aIMessage.create({
      data: { conversationId: conversation.id, role: 'user', content: input.message },
    });
    const assistantMsg = await tx.aIMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'assistant',
        content: replyData.reply,
        provider: replyData.provider,
        model: replyData.model,
        promptVersion: replyData.prompt_version,
        citations: replyData.citations as Prisma.InputJsonValue,
        tokenEstimate: replyData.token_estimate,
        latencyMs: replyData.latency_ms,
      },
    });

      return { conversation, assistantMsg };
    });
    if (!cancellation.signal.aborted) res.json({ success: true, data: { conversationId: conversation.id, messageId: assistantMsg.id, ...replyData } });
  })
);

erpRouter.post(
  '/ai/messages/:id/feedback',
  requirePermission('ai:use'),
  asyncHandler(async (req, res) => {
    const input = AiFeedbackSchema.parse(req.body);
    const updated = await prisma.aIMessage.update({
      where: { id: String(req.params.id) },
      data: { feedbackRating: input.rating, feedbackNote: input.comment ?? null },
    });
    res.json({ success: true, data: updated });
  })
);

erpRouter.get(
  '/ai/agent/runs',
  requirePermission('ai:use'),
  asyncHandler(async (req, res) => {
    const runs = await prisma.agentRun.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { checkpoints: { orderBy: { createdAt: 'asc' } }, toolExecutions: { orderBy: { createdAt: 'asc' } }, user: { select: { fullName: true } } },
      orderBy: { startedAt: 'desc' },
      take: 30,
    });
    res.json({ success: true, data: runs });
  })
);

erpRouter.post(
  '/ai/agent/runs',
  requirePermission('ai:agent_propose'),
  asyncHandler(async (req, res) => {
    const input = AgentProposalRequestSchema.parse(req.body);
    const auth = req.auth!;
    const flag = await prisma.featureFlag.findFirst({ where: { organizationId: auth.organizationId, key: 'agent_pr_enabled' } });
    if (!env.aiEnabled || (flag && !flag.enabled)) {
      throw new AppError(503, ERROR_CODES.AI_DISABLED, 'PR Agent is disabled by administrator.');
    }

    const [vendors, balances, budget] = await Promise.all([
      prisma.vendor.findMany({ where: { organizationId: auth.organizationId, isActive: true }, take: 5 }),
      prisma.inventoryBalance.findMany({
        where: { organizationId: auth.organizationId },
        include: { product: true },
        take: 100,
      }),
      prisma.budget.findFirst({ where: { organizationId: auth.organizationId, ...(input.departmentId ? { departmentId: input.departmentId } : {}) } }),
    ]);

    const lowStock = balances
      .filter((b) => b.quantityOnHand.lte(b.product.reorderPoint))
      .slice(0, 3)
      .map((b) => ({
        product_id: b.productId,
        sku: b.product.sku,
        name: b.product.name,
        reorder_qty: b.product.reorderQty.toString(),
        standard_cost: b.product.standardCost.toString(),
      }));

    let plan: {
      status: string;
      iterations: number;
      max_iterations: number;
      checkpoints: Array<Record<string, unknown>>;
      tool_executions: Array<Record<string, unknown>>;
      proposal: Record<string, unknown> | null;
      error_message: string | null;
    };

    try {
      plan = await biAiClient.agentPlan({
        prompt: input.prompt,
        role_code: auth.role,
        vendors: vendors.map((v) => ({ id: v.id, name: v.name })),
        low_stock_items: lowStock,
        budget: budget ? { department_id: budget.departmentId, allocated: budget.allocated.toString(), spent: budget.spent.toString(), committed: budget.committed.toString() } : {},
      });
    } catch {
      plan = {
        status: 'FAILED',
        iterations: 0,
        max_iterations: 6,
        checkpoints: [{ step: 'planner_unavailable', status: 'FAILED' }],
        tool_executions: [],
        proposal: null,
        error_message: 'PR planning is temporarily unavailable. Procurement forms remain available.',
      };
    }

    const status = plan.status === 'AWAITING_APPROVAL' && plan.proposal
      ? AgentRunStatus.AWAITING_APPROVAL
      : plan.status === 'BLOCKED' ? AgentRunStatus.BLOCKED : AgentRunStatus.FAILED;
    const run = await prisma.agentRun.create({
      data: {
        organizationId: auth.organizationId,
        userId: auth.userId,
        prompt: input.prompt,
        status,
        iterations: plan.iterations,
        maxIterations: plan.max_iterations,
        proposal: plan.proposal ? (plan.proposal as Prisma.InputJsonValue) : Prisma.JsonNull,
        errorMessage: plan.error_message,
        checkpoints: {
          create: plan.checkpoints.map((cp) => ({ stepName: String(cp.step ?? 'step'), state: cp as Prisma.InputJsonValue })),
        },
        toolExecutions: {
          create: plan.tool_executions.map((t) => ({
            toolName: String(t.tool ?? 'tool'),
            arguments: (t.arguments ?? {}) as Prisma.InputJsonValue,
            output: (t.output ?? {}) as Prisma.InputJsonValue,
            status: String(t.status ?? 'ALLOWED'),
          })),
        },
      },
      include: { checkpoints: true, toolExecutions: true },
    });

    res.status(201).json({ success: true, data: run });
  })
);

// ============================================================
// ADMIN & GOVERNANCE
// ============================================================
erpRouter.get(
  '/admin/users',
  requirePermission('user:read'),
  asyncHandler(async (req, res) => {
    const memberships = await prisma.membership.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        user: { select: { id: true, email: true, fullName: true, jobTitle: true, isActive: true, lastLoginAt: true } },
        role: true,
        branch: { select: { code: true, name: true } },
        department: { select: { code: true, name: true } },
      },
    });
    res.json({ success: true, data: memberships });
  })
);

erpRouter.get(
  '/admin/audit-logs',
  requirePermission('audit:read'),
  asyncHandler(async (req, res) => {
    const logs = await prisma.auditLog.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { actor: { select: { fullName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: logs });
  })
);

erpRouter.get(
  '/admin/jobs',
  requirePermission('jobs:read'),
  asyncHandler(async (req, res) => {
    const [outbox, jobs, integrations] = await Promise.all([
      prisma.outboxEvent.findMany({ where: { organizationId: req.auth!.organizationId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.jobExecution.findMany({ where: { organizationId: req.auth!.organizationId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.integrationEvent.findMany({ where: { organizationId: req.auth!.organizationId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    res.json({ success: true, data: { outbox, jobs, integrations } });
  })
);

erpRouter.post(
  '/admin/outbox/:id/replay',
  requirePermission('jobs:replay'),
  asyncHandler(async (req, res) => {
    const updated = await prisma.outboxEvent.updateMany({
      where: {
        id: String(req.params.id),
        organizationId: req.auth!.organizationId,
        status: { in: [OutboxStatus.FAILED, OutboxStatus.DEAD_LETTER] },
      },
      data: { status: OutboxStatus.PENDING, attempts: 0, scheduledAt: new Date(), lastError: null },
    });
    res.json({ success: true, data: { replayed: updated.count > 0 } });
  })
);

erpRouter.get(
  '/admin/governance',
  requirePermission('ai:governance'),
  asyncHandler(async (req, res) => {
    const [featureFlags, promptVersions, knowledgeDocs, webhooks] = await Promise.all([
      prisma.featureFlag.findMany({ where: { organizationId: req.auth!.organizationId }, orderBy: { key: 'asc' } }),
      prisma.promptVersion.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.knowledgeDocument.findMany({ where: { organizationId: req.auth!.organizationId }, select: { id: true, title: true, category: true, allowedRoles: true, isRevoked: true, version: true } }),
      prisma.webhookEvent.findMany({ where: { organizationId: req.auth!.organizationId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    res.json({ success: true, data: { featureFlags, promptVersions, knowledgeDocs, webhooks } });
  })
);

erpRouter.patch(
  '/admin/feature-flags/:key',
  requirePermission('featureflag:manage'),
  asyncHandler(async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const orgId = req.auth!.organizationId;
    const existing = await prisma.featureFlag.findFirst({ where: { organizationId: orgId, key: String(req.params.key) } });
    if (!existing) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Feature flag not found.');
    const updated = await prisma.featureFlag.update({ where: { id: existing.id }, data: { enabled } });
    await writeAuditLog(prisma, {
      organizationId: orgId,
      actorId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'FEATURE_FLAG_UPDATED',
      entityType: 'FEATURE_FLAG',
      entityId: updated.id,
      afterState: { key: updated.key, enabled },
    });
    res.json({ success: true, data: updated });
  })
);

erpRouter.get(
  '/admin/system-health',
  requirePermission('system:health'),
  asyncHandler(async (_req, res) => {
    const [finance, biAi] = await Promise.all([financeEngineClient.health(), biAiClient.health()]);
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    res.json({
      success: true,
      data: {
        api: { ok: true, uptimeSeconds: Math.round(process.uptime()) },
        database: { ok: dbOk },
        financeEngine: finance,
        biAiService: biAi,
        redisConfigured: Boolean(env.redisUrl),
      },
    });
  })
);

// Helper trigger for outbox testing
erpRouter.post(
  '/admin/test-outbox',
  requirePermission('integration:manage'),
  asyncHandler(async (req, res) => {
    const ev = await enqueueOutboxEvent(prisma, {
      organizationId: req.auth!.organizationId,
      eventType: 'APPROVAL_REQUESTED',
      aggregateType: 'SYSTEM_TEST',
      aggregateId: makeDocNumber('TST'),
      payload: { triggeredBy: req.auth!.email },
    });
    res.status(201).json({ success: true, data: ev });
  })
);
