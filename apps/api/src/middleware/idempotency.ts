import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { prisma, Prisma } from '@enterprisex/database';
import { ERROR_CODES } from '@enterprisex/shared';

export async function idempotencyMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const key = (req.headers['idempotency-key'] as string | undefined)?.trim();
  if (!key || !req.auth || !['POST', 'PUT', 'PATCH'].includes(req.method)) {
    next();
    return;
  }

  const orgId = req.auth.organizationId;
  const reqHash = crypto.createHash('sha256').update(JSON.stringify([
    req.auth.userId, req.auth.role, req.method, req.originalUrl, req.body ?? {},
  ])).digest('hex');

  const existing = await prisma.idempotencyKey.findUnique({
    where: { organizationId_key: { organizationId: orgId, key } },
  });

  if (existing && existing.expiresAt > new Date()) {
    if (existing.requestHash !== reqHash) {
      res.status(409).json({
        success: false,
        error: {
          code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
          message: 'Idempotency-Key reused with a different request payload.',
          correlationId: req.correlationId,
        },
      });
      return;
    }
    res.status(existing.statusCode).json({
      ...(existing.responseBody as Record<string, unknown>),
      meta: { ...((existing.responseBody as { meta?: Record<string, unknown> })?.meta ?? {}), replayed: true },
    });
    return;
  }

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 500) {
      prisma.idempotencyKey
        .upsert({
          where: { organizationId_key: { organizationId: orgId, key } },
          update: {
            statusCode: res.statusCode,
            responseBody: body as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
          },
          create: {
            organizationId: orgId,
            key,
            requestHash: reqHash,
            endpoint: req.originalUrl,
            statusCode: res.statusCode,
            responseBody: body as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
          },
        })
        .catch(() => {
          // Best-effort idempotency record persistence
        });
    }
    return originalJson(body);
  }) as Response['json'];

  next();
}
