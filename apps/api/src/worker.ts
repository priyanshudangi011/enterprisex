import 'dotenv/config';
import { prisma, OutboxStatus, ReservationStatus, JobStatus } from '@enterprisex/database';

/**
 * EnterpriseX Durable Outbox & Maintenance Background Worker.
 * Runs safely with PostgreSQL as the authoritative state store (works both alongside
 * Redis/BullMQ and in durable PostgreSQL fallback mode).
 * Survives restarts without duplicating processed events.
 */

const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_MS || 5000);
let stopping = false;

async function processOutboxBatch() {
  const events = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "OutboxEvent"
    WHERE status IN ('PENDING', 'FAILED')
      AND "scheduledAt" <= NOW() AND attempts < "maxAttempts"
    ORDER BY "scheduledAt", "createdAt"
    LIMIT 20
  `;

  for (const { id } of events) {
    let claimedAttempt: number | undefined;
    try {
      await prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "OutboxEvent"
          WHERE id = ${id}::uuid AND status IN ('PENDING', 'FAILED')
            AND "scheduledAt" <= NOW() AND attempts < "maxAttempts"
          FOR UPDATE SKIP LOCKED
        `;
        if (!locked) return;

        const event = await tx.outboxEvent.findUniqueOrThrow({ where: { id } });
        const attempt = event.attempts + 1;
        claimedAttempt = attempt;
        const startedAt = new Date();

        // The sandbox delivery and completion share the claim transaction.
        // A crash before commit leaves the event eligible for another worker.
        if (event.eventType === 'APPROVAL_REQUESTED') {
          await tx.integrationEvent.create({
            data: {
              organizationId: event.organizationId,
              adapter: 'sandbox_email',
              direction: 'OUTBOUND',
              status: 'DELIVERED',
              reference: event.aggregateId,
              isSandbox: true,
              payload: { ...(event.payload as object), template: 'approval_reminder', outboxEventId: id },
            },
          });
        }
        await tx.jobExecution.create({
          data: {
            organizationId: event.organizationId,
            queueName: 'enterprisex-outbox',
            jobName: event.eventType,
            externalJobId: id,
            status: JobStatus.COMPLETED,
            attempts: attempt,
            payload: event.payload as object,
            startedAt,
            finishedAt: new Date(),
          },
        });
        await tx.outboxEvent.update({
          where: { id },
          data: { status: OutboxStatus.PUBLISHED, attempts: attempt, publishedAt: new Date(), lastError: null },
        });
      });
    } catch (error) {
      if (claimedAttempt === undefined) throw error;
      const attempt = claimedAttempt;
      const message = 'Sandbox outbox transaction failed';
      await prisma.$transaction(async (tx) => {
        const event = await tx.outboxEvent.findUniqueOrThrow({ where: { id } });
        const deadLetter = attempt >= event.maxAttempts;
        const retry = await tx.outboxEvent.updateMany({
          where: { id, status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] }, attempts: attempt - 1 },
          data: {
            status: deadLetter ? OutboxStatus.DEAD_LETTER : OutboxStatus.FAILED,
            attempts: attempt,
            lastError: message,
            scheduledAt: new Date(Date.now() + 15000 * attempt),
          },
        });
        if (retry.count === 0) return;
        await tx.jobExecution.create({
          data: {
            organizationId: event.organizationId,
            queueName: 'enterprisex-outbox',
            jobName: event.eventType,
            externalJobId: id,
            status: deadLetter ? JobStatus.DEAD_LETTER : JobStatus.FAILED,
            attempts: attempt,
            errorMessage: message,
            finishedAt: new Date(),
          },
        });
      });
    }
  }
}

async function expireStaleReservations() {
  const expired = await prisma.stockReservation.findMany({
    where: { status: ReservationStatus.ACTIVE, expiresAt: { lte: new Date() } },
    take: 50,
  });

  for (const r of expired) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "InventoryBalance"
        WHERE "organizationId" = ${r.organizationId}::uuid
          AND "warehouseId" = ${r.warehouseId}::uuid AND "productId" = ${r.productId}::uuid
        FOR UPDATE
      `;
      const current = await tx.stockReservation.findUniqueOrThrow({ where: { id: r.id } });
      const updated = await tx.stockReservation.updateMany({
        where: { id: r.id, status: ReservationStatus.ACTIVE, expiresAt: { lte: new Date() } },
        data: { status: ReservationStatus.EXPIRED },
      });
      if (updated.count === 0) return;

      const balance = await tx.inventoryBalance.updateMany({
        where: {
          organizationId: r.organizationId,
          warehouseId: r.warehouseId,
          productId: r.productId,
          quantityReserved: { gte: current.quantity },
        },
        data: { quantityReserved: { decrement: current.quantity } },
      });
      if (balance.count !== 1) throw new Error('Reservation balance needs reconciliation');
    });
  }
}

async function tick() {
  if (stopping) return;
  try {
    await processOutboxBatch();
    await expireStaleReservations();
  } catch (err) {
    console.error('[EnterpriseX Worker] Tick error:', err);
  }
  if (!stopping) {
    setTimeout(() => void tick(), POLL_INTERVAL_MS);
  }
}

console.log('EnterpriseX Durable Background Worker started (outbox + reservation expiry).');
void tick();

async function shutdown(sig: string) {
  console.log(`[Worker] Received ${sig}, exiting gracefully...`);
  stopping = true;
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
