import { Prisma, prisma } from '@enterprisex/database';

type TxClient = Prisma.TransactionClient | typeof prisma;

export async function writeAuditLog(
  tx: TxClient,
  params: {
    organizationId: string;
    actorId?: string | null;
    actorRole?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    correlationId?: string | null;
    ipAddress?: string | null;
    beforeState?: unknown;
    afterState?: unknown;
  }
) {
  return tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorId: params.actorId ?? null,
      actorRole: params.actorRole ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      correlationId: params.correlationId ?? null,
      ipAddress: params.ipAddress ?? null,
      beforeState: params.beforeState ? (params.beforeState as Prisma.InputJsonValue) : Prisma.JsonNull,
      afterState: params.afterState ? (params.afterState as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });
}

export async function enqueueOutboxEvent(
  tx: TxClient,
  params: {
    organizationId: string;
    eventType: string;
    aggregateType: string;
    aggregateId: string;
    payload: Record<string, unknown>;
  }
) {
  return tx.outboxEvent.create({
    data: {
      organizationId: params.organizationId,
      eventType: params.eventType,
      aggregateType: params.aggregateType,
      aggregateId: params.aggregateId,
      payload: params.payload as Prisma.InputJsonValue,
      status: 'PENDING',
    },
  });
}

export async function createNotification(
  tx: TxClient,
  params: {
    organizationId: string;
    userId: string;
    title: string;
    message: string;
    severity?: 'INFO' | 'WARNING' | 'ERROR' | 'SUCCESS';
    link?: string;
  }
) {
  return tx.notification.create({
    data: {
      organizationId: params.organizationId,
      userId: params.userId,
      title: params.title,
      message: params.message,
      severity: params.severity ?? 'INFO',
      link: params.link,
    },
  });
}
