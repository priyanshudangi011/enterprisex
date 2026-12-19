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
  const events = await prisma.outboxEvent.findMany({
    where: {
      status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] },
      scheduledAt: { lte: new Date() },
      attempts: { lt: 5 },
    },
    orderBy: { createdAt: 'asc' },
    take: 20,
  });

  for (const ev of events) {
    // Atomic claim to avoid duplicate processing across restarts/replicas
    const claimed = await prisma.outboxEvent.updateMany({
      where: { id: ev.id, status: ev.status },
      data: { status: OutboxStatus.PROCESSING, attempts: { increment: 1 } },
    });
    if (claimed.count === 0) continue;

    const jobExec = await prisma.jobExecution.create({
      data: {
        organizationId: ev.organizationId,
        queueName: 'enterprisex-outbox',
        jobName: ev.eventType,
        status: JobStatus.RUNNING,
        attempts: ev.attempts + 1,
        payload: ev.payload as object,
        startedAt: new Date(),
      },
    });

    try {
      // Simulate sandbox notification / integration dispatch
      if (ev.eventType === 'APPROVAL_REQUESTED') {
        await prisma.integrationEvent.create({
          data: {
            organizationId: ev.organizationId,
            adapter: 'sandbox_email',
            direction: 'OUTBOUND',
            status: 'DELIVERED',
            reference: ev.aggregateId,
            isSandbox: true,
            payload: { template: 'approval_reminder', ...(ev.payload as object) },
          },
        });
      }

      await prisma.$transaction([
        prisma.outboxEvent.update({
          where: { id: ev.id },
          data: { status: OutboxStatus.PUBLISHED, publishedAt: new Date(), lastError: null },
        }),
        prisma.jobExecution.update({
          where: { id: jobExec.id },
          data: { status: JobStatus.COMPLETED, finishedAt: new Date(), result: { dispatched: true } },
        }),
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown worker error';
      const deadLetter = ev.attempts + 1 >= ev.maxAttempts;
      await prisma.$transaction([
        prisma.outboxEvent.update({
          where: { id: ev.id },
          data: {
            status: deadLetter ? OutboxStatus.DEAD_LETTER : OutboxStatus.FAILED,
            lastError: msg,
            scheduledAt: new Date(Date.now() + 15000 * (ev.attempts + 1)),
          },
        }),
        prisma.jobExecution.update({
          where: { id: jobExec.id },
          data: { status: deadLetter ? JobStatus.DEAD_LETTER : JobStatus.FAILED, errorMessage: msg, finishedAt: new Date() },
        }),
      ]);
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
      const updated = await tx.stockReservation.updateMany({
        where: { id: r.id, status: ReservationStatus.ACTIVE },
        data: { status: ReservationStatus.EXPIRED },
      });
      if (updated.count === 0) return;

      const bal = await tx.inventoryBalance.findUnique({
        where: { organizationId_warehouseId_productId: { organizationId: r.organizationId, warehouseId: r.warehouseId, productId: r.productId } },
      });
      if (bal) {
        const nextReserved = bal.quantityReserved.gte(r.quantity) ? bal.quantityReserved.sub(r.quantity) : 0;
        await tx.inventoryBalance.update({
          where: { id: bal.id },
          data: { quantityReserved: nextReserved },
        });
      }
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
