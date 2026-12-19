import { Prisma, prisma, DocumentStatus, ReservationStatus, StockMovementType } from '@enterprisex/database';
import {
  ERROR_CODES,
  multiplyQtyPrice,
  percentOfMoney,
  addMoney,
  parseDecimalToScaled,
  formatScaledDecimal,
} from '@enterprisex/shared';
import { AppError } from '../../lib/errors.js';
import { writeAuditLog } from '../../lib/audit.js';
import { createBalancedJournalInTx, makeDocNumber } from '../accounting/accounting.service.js';

export async function createSalesOrder(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: {
    customerId: string;
    branchId: string;
    warehouseId: string;
    quotationId?: string;
    currencyCode?: string;
    notes?: string;
    lines: Array<{ productId: string; quantity: string; unitPrice: string; taxRatePercent: string; description?: string }>;
  }
) {
  return prisma.$transaction(async (tx) => {
    const [customer, branch, wh] = await Promise.all([
      tx.customer.findFirst({ where: { id: input.customerId, organizationId } }),
      tx.branch.findFirst({ where: { id: input.branchId, organizationId } }),
      tx.warehouse.findFirst({ where: { id: input.warehouseId, organizationId } }),
    ]);
    if (!customer || !branch || !wh) {
      throw new AppError(400, ERROR_CODES.TENANT_VIOLATION, 'Customer, branch, or warehouse does not belong to organization.');
    }

    let subtotal = '0.00';
    let taxTotal = '0.00';
    const linesData = [];
    for (const line of input.lines) {
      const prod = await tx.product.findFirst({ where: { id: line.productId, organizationId } });
      if (!prod) throw new AppError(404, ERROR_CODES.NOT_FOUND, `Product ${line.productId} not found.`);
      const sub = multiplyQtyPrice(line.quantity, line.unitPrice);
      const tax = percentOfMoney(sub, line.taxRatePercent);
      subtotal = addMoney(subtotal, sub);
      taxTotal = addMoney(taxTotal, tax);
      linesData.push({
        productId: prod.id,
        description: line.description ?? prod.name,
        quantity: new Prisma.Decimal(line.quantity),
        unitPrice: new Prisma.Decimal(line.unitPrice),
        taxRatePercent: new Prisma.Decimal(line.taxRatePercent),
        taxAmount: new Prisma.Decimal(tax),
        lineTotal: new Prisma.Decimal(sub),
      });
    }
    const totalAmount = addMoney(subtotal, taxTotal);

    const so = await tx.salesOrder.create({
      data: {
        organizationId,
        number: makeDocNumber('SO'),
        customerId: customer.id,
        branchId: branch.id,
        warehouseId: wh.id,
        quotationId: input.quotationId ?? null,
        createdById: actorId,
        status: DocumentStatus.APPROVED,
        currencyCode: input.currencyCode ?? 'INR',
        subtotal: new Prisma.Decimal(subtotal),
        taxTotal: new Prisma.Decimal(taxTotal),
        totalAmount: new Prisma.Decimal(totalAmount),
        notes: input.notes ?? null,
        lines: { create: linesData },
      },
      include: { lines: { include: { product: true } }, customer: true, warehouse: true },
    });

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'SO_CREATED',
      entityType: 'SALES_ORDER',
      entityId: so.id,
      afterState: { number: so.number, totalAmount, customer: customer.name },
    });
    return so;
  });
}

export async function reserveStockForSalesOrder(organizationId: string, salesOrderId: string, actorId: string, actorRole: string, ttlHours = 24) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${salesOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    const so = await tx.salesOrder.findFirst({ where: { id: salesOrderId, organizationId }, include: { lines: true } });
    if (!so) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Sales order not found.');

    const reservations = [];
    const requiredByProduct = new Map<string, bigint>();
    for (const line of so.lines) {
      const required = parseDecimalToScaled(line.quantity.toString(), 4) - parseDecimalToScaled(line.shippedQuantity.toString(), 4);
      requiredByProduct.set(line.productId, (requiredByProduct.get(line.productId) ?? 0n) + required);
    }
    for (const productId of [...requiredByProduct.keys()].sort()) {
      // Lock balance row to prevent overselling under concurrent requests
      const rows = await tx.$queryRaw<Array<{ id: string; quantityOnHand: Prisma.Decimal; quantityReserved: Prisma.Decimal }>>`
        SELECT id, "quantityOnHand", "quantityReserved"
        FROM "InventoryBalance"
        WHERE "organizationId" = ${organizationId}::uuid
          AND "warehouseId" = ${so.warehouseId}::uuid
          AND "productId" = ${productId}::uuid
        FOR UPDATE
      `;
      const bal = rows[0];
      const onHand = bal ? parseDecimalToScaled(bal.quantityOnHand.toString(), 4) : 0n;
      const reserved = bal ? parseDecimalToScaled(bal.quantityReserved.toString(), 4) : 0n;
      const existing = await tx.stockReservation.findMany({
        where: { organizationId, salesOrderId, productId, status: ReservationStatus.ACTIVE },
      });
      const alreadyReserved = existing.reduce((sum, item) => sum + parseDecimalToScaled(item.quantity.toString(), 4), 0n);
      const needed = requiredByProduct.get(productId)! - alreadyReserved;
      reservations.push(...existing);
      if (needed <= 0n) continue;

      if (!bal || onHand - reserved < needed) {
        throw new AppError(
          409,
          ERROR_CODES.INSUFFICIENT_STOCK,
          `Insufficient available stock for reservation (available=${formatScaledDecimal(onHand - reserved, 4)}, needed=${formatScaledDecimal(needed, 4)}).`
        );
      }

      await tx.inventoryBalance.update({
        where: { id: bal.id },
        data: { quantityReserved: new Prisma.Decimal(formatScaledDecimal(reserved + needed, 4)), version: { increment: 1 } },
      });

      const resv = await tx.stockReservation.create({
        data: {
          organizationId,
          warehouseId: so.warehouseId,
          productId,
          salesOrderId: so.id,
          quantity: new Prisma.Decimal(formatScaledDecimal(needed, 4)),
          status: ReservationStatus.ACTIVE,
          expiresAt: new Date(Date.now() + ttlHours * 3600000),
        },
      });
      reservations.push(resv);
    }

    await writeAuditLog(tx, {
      organizationId,
      actorId,
      actorRole,
      action: 'STOCK_RESERVED',
      entityType: 'SALES_ORDER',
      entityId: so.id,
      afterState: { number: so.number, reservationsCount: reservations.length },
    });

    return reservations;
  });
}

export async function shipSalesOrderAndPostCogs(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: {
    salesOrderId: string;
    carrier?: string;
    trackingNumber?: string;
    lines: Array<{ salesOrderLineId: string; quantityShipped: string }>;
  }
) {
  if (new Set(input.lines.map((line) => line.salesOrderLineId)).size !== input.lines.length) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'A shipment can list each order line once.');
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${input.salesOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    const so = await tx.salesOrder.findFirst({ where: { id: input.salesOrderId, organizationId }, include: { lines: true } });
    if (!so) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Sales order not found.');

    let totalCogs = '0.00';
    const shipLinesData = [];

    for (const reqLine of input.lines) {
      const soLine = so.lines.find((l) => l.id === reqLine.salesOrderLineId);
      if (!soLine) throw new AppError(404, ERROR_CODES.NOT_FOUND, `SO line ${reqLine.salesOrderLineId} not found.`);

      const qtyShip = parseDecimalToScaled(reqLine.quantityShipped, 4);
      const remaining = parseDecimalToScaled(soLine.quantity.toString(), 4) - parseDecimalToScaled(soLine.shippedQuantity.toString(), 4);
      if (qtyShip > remaining) {
        throw new AppError(409, ERROR_CODES.CONFLICT, 'Shipment quantity exceeds remaining unshipped order quantity.');
      }

      const balRows = await tx.$queryRaw<Array<{ id: string; quantityOnHand: Prisma.Decimal; quantityReserved: Prisma.Decimal; avgUnitCost: Prisma.Decimal }>>`
        SELECT id, "quantityOnHand", "quantityReserved", "avgUnitCost"
        FROM "InventoryBalance"
        WHERE "organizationId" = ${organizationId}::uuid
          AND "warehouseId" = ${so.warehouseId}::uuid
          AND "productId" = ${soLine.productId}::uuid
        FOR UPDATE
      `;
      const bal = balRows[0];
      const onHand = bal ? parseDecimalToScaled(bal.quantityOnHand.toString(), 4) : 0n;
      const reserved = bal ? parseDecimalToScaled(bal.quantityReserved.toString(), 4) : 0n;
      if (!bal || onHand < qtyShip) {
        throw new AppError(409, ERROR_CODES.INSUFFICIENT_STOCK, 'Insufficient physical stock to ship.');
      }

      const orderReservations = await tx.stockReservation.findMany({
        where: { organizationId, salesOrderId: so.id, productId: soLine.productId, status: ReservationStatus.ACTIVE },
        orderBy: { createdAt: 'asc' },
      });
      const orderReserved = orderReservations.reduce((sum, item) => sum + parseDecimalToScaled(item.quantity.toString(), 4), 0n);
      if (onHand - reserved + orderReserved < qtyShip) {
        throw new AppError(409, ERROR_CODES.INSUFFICIENT_STOCK, 'Physical stock is reserved for another order.');
      }
      const newOnHandStr = formatScaledDecimal(onHand - qtyShip, 4);
      const consumeReserved = orderReserved < qtyShip ? orderReserved : qtyShip;
      const newReserved = reserved - consumeReserved;
      const avgCostStr = bal.avgUnitCost.toString();
      const lineCogs = multiplyQtyPrice(reqLine.quantityShipped, avgCostStr);
      totalCogs = addMoney(totalCogs, lineCogs);

      await tx.inventoryBalance.update({
        where: { id: bal.id },
        data: {
          quantityOnHand: new Prisma.Decimal(newOnHandStr),
          quantityReserved: new Prisma.Decimal(formatScaledDecimal(newReserved, 4)),
          totalValue: new Prisma.Decimal(multiplyQtyPrice(newOnHandStr, avgCostStr)),
          version: { increment: 1 },
        },
      });

      await tx.stockMovement.create({
        data: {
          organizationId,
          warehouseId: so.warehouseId,
          productId: soLine.productId,
          movementType: StockMovementType.SHIPMENT_ISSUE,
          quantityDelta: new Prisma.Decimal(`-${reqLine.quantityShipped}`),
          unitCost: bal.avgUnitCost,
          totalCost: new Prisma.Decimal(lineCogs),
          balanceAfter: new Prisma.Decimal(newOnHandStr),
          referenceType: 'SALES_ORDER',
          referenceId: so.number,
          createdById: actorId,
        },
      });

      let reservedToConsume = consumeReserved;
      for (const reservation of orderReservations) {
        if (reservedToConsume === 0n) break;
        const quantity = parseDecimalToScaled(reservation.quantity.toString(), 4);
        const consumed = quantity < reservedToConsume ? quantity : reservedToConsume;
        await tx.stockReservation.update({
          where: { id: reservation.id },
          data: consumed === quantity ? { status: ReservationStatus.CONSUMED }
            : { quantity: new Prisma.Decimal(formatScaledDecimal(quantity - consumed, 4)) },
        });
        reservedToConsume -= consumed;
      }

      await tx.salesOrderLine.update({
        where: { id: soLine.id },
        data: { shippedQuantity: new Prisma.Decimal(formatScaledDecimal(parseDecimalToScaled(soLine.shippedQuantity.toString(), 4) + qtyShip, 4)) },
      });

      shipLinesData.push({
        salesOrderLineId: soLine.id,
        productId: soLine.productId,
        quantityShipped: new Prisma.Decimal(reqLine.quantityShipped),
        unitCost: bal.avgUnitCost,
        lineCogs: new Prisma.Decimal(lineCogs),
      });
    }

    const shipment = await tx.shipment.create({
      data: {
        organizationId,
        number: makeDocNumber('SHP'),
        salesOrderId: so.id,
        warehouseId: so.warehouseId,
        carrier: input.carrier ?? 'EnterpriseX Logistics (Sandbox)',
        trackingNumber: input.trackingNumber ?? `TRK-${Date.now()}`,
        status: DocumentStatus.COMPLETED,
        totalCogs: new Prisma.Decimal(totalCogs),
        shippedById: actorId,
        lines: { create: shipLinesData },
      },
      include: { lines: true },
    });

    // Post COGS Journal: Dr COGS (5000) / Cr Inventory Asset (1300)
    const journal = await createBalancedJournalInTx(tx, {
      organizationId,
      actorId,
      actorRole,
      description: `Shipment ${shipment.number} COGS for ${so.number}`,
      sourceType: 'SHIPMENT_COGS',
      sourceId: shipment.id,
      postImmediately: true,
      lines: [
        { accountCode: '5000', debit: totalCogs, credit: '0.00', description: `COGS (${shipment.number})` },
        { accountCode: '1300', debit: '0.00', credit: totalCogs, description: `Inventory issued (${so.number})` },
      ],
    });
    await tx.shipment.update({ where: { id: shipment.id }, data: { journalEntryId: journal.id } });

    const refreshed = await tx.salesOrderLine.findMany({ where: { salesOrderId: so.id } });
    const complete = refreshed.every((l) => l.shippedQuantity.gte(l.quantity));
    await tx.salesOrder.update({
      where: { id: so.id },
      data: { status: complete ? DocumentStatus.COMPLETED : DocumentStatus.PARTIAL, version: { increment: 1 } },
    });

    return { shipment: { ...shipment, journalEntryId: journal.id }, journal };
  });
}

export async function createCustomerInvoiceFromSO(organizationId: string, salesOrderId: string, actorId: string, actorRole: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SalesOrder" WHERE id = ${salesOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    const so = await tx.salesOrder.findFirst({ where: { id: salesOrderId, organizationId }, include: { lines: true, customer: true } });
    if (!so) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Sales order not found.');

    const existing = await tx.customerInvoice.findFirst({
      where: { organizationId, salesOrderId },
      include: { lines: true, customer: true },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) {
      const journal = existing.journalEntryId
        ? await tx.journalEntry.findUnique({ where: { id: existing.journalEntryId }, include: { lines: true } })
        : null;
      return { invoice: existing, journal, replayed: true };
    }

    const invoice = await tx.customerInvoice.create({
      data: {
        organizationId,
        customerId: so.customerId,
        salesOrderId: so.id,
        invoiceNumber: makeDocNumber('CINV'),
        status: DocumentStatus.APPROVED,
        currencyCode: so.currencyCode,
        subtotal: so.subtotal,
        taxTotal: so.taxTotal,
        totalAmount: so.totalAmount,
        dueDate: new Date(Date.now() + (so.customer.paymentTermsDays || 30) * 86400000),
        lines: {
          create: so.lines.map((l) => ({
            productId: l.productId,
            description: l.description ?? 'Order line',
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRatePercent: l.taxRatePercent,
            taxAmount: l.taxAmount,
            lineTotal: l.lineTotal,
          })),
        },
      },
      include: { lines: true, customer: true },
    });

    const creditLines: Array<{ accountCode: string; debit: string; credit: string; description: string }> = [
      { accountCode: '4000', debit: '0.00', credit: so.subtotal.toString(), description: `Sales Revenue (${invoice.invoiceNumber})` },
    ];
    if (parseDecimalToScaled(so.taxTotal.toString(), 2) > 0n) {
      creditLines.push({ accountCode: '2200', debit: '0.00', credit: so.taxTotal.toString(), description: `Output GST (${invoice.invoiceNumber})` });
    }

    const journal = await createBalancedJournalInTx(tx, {
      organizationId,
      actorId,
      actorRole,
      description: `Customer invoice ${invoice.invoiceNumber} for ${so.customer.name}`,
      sourceType: 'CUSTOMER_INVOICE',
      sourceId: invoice.id,
      postImmediately: true,
      lines: [
        { accountCode: '1200', debit: so.totalAmount.toString(), credit: '0.00', description: `AR (${so.customer.name})` },
        ...creditLines,
      ],
    });
    await tx.customerInvoice.update({ where: { id: invoice.id }, data: { journalEntryId: journal.id } });

    return { invoice: { ...invoice, journalEntryId: journal.id }, journal, replayed: false };
  });
}

export async function createCreditNote(
  organizationId: string,
  actorId: string,
  actorRole: string,
  input: { customerInvoiceId: string; amount: string; reason: string }
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CustomerInvoice" WHERE id = ${input.customerInvoiceId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    const ci = await tx.customerInvoice.findFirst({ where: { id: input.customerInvoiceId, organizationId }, include: { customer: true } });
    if (!ci) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Customer invoice not found.');
    const creditCents = parseDecimalToScaled(input.amount, 2);
    const maxCredit = parseDecimalToScaled(ci.totalAmount.toString(), 2) - parseDecimalToScaled(ci.creditedAmount.toString(), 2);
    if (creditCents > maxCredit) {
      throw new AppError(409, ERROR_CODES.CONFLICT, 'Credit note exceeds remaining invoice amount.');
    }

    const cn = await tx.creditNote.create({
      data: {
        organizationId,
        number: makeDocNumber('CN'),
        customerInvoiceId: ci.id,
        amount: new Prisma.Decimal(input.amount),
        reason: input.reason,
        createdById: actorId,
      },
    });

    const journal = await createBalancedJournalInTx(tx, {
      organizationId,
      actorId,
      actorRole,
      description: `Credit note ${cn.number} for ${ci.invoiceNumber}`,
      sourceType: 'CREDIT_NOTE',
      sourceId: cn.id,
      postImmediately: true,
      lines: [
        { accountCode: '4100', debit: input.amount, credit: '0.00', description: `Sales Return (${cn.number})` },
        { accountCode: '1200', debit: '0.00', credit: input.amount, description: `AR reduction (${ci.invoiceNumber})` },
      ],
    });

    await tx.creditNote.update({ where: { id: cn.id }, data: { journalEntryId: journal.id } });
    await tx.customerInvoice.update({
      where: { id: ci.id },
      data: {
        creditedAmount: new Prisma.Decimal(formatScaledDecimal(parseDecimalToScaled(ci.creditedAmount.toString(), 2) + creditCents, 2)),
        version: { increment: 1 },
      },
    });
    return { creditNote: { ...cn, journalEntryId: journal.id }, journal };
  });
}
