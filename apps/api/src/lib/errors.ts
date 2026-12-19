import type { Request, Response, NextFunction } from 'express';
import { ERROR_CODES, type ErrorCode } from '@enterprisex/shared';
import { ZodError } from 'zod';
import { Prisma } from '@enterprisex/database';

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: ErrorCode,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const correlationId = (req as Request & { correlationId?: string }).correlationId;

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: { code: err.code, message: err.message, details: err.details, correlationId },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Request validation failed.',
        details: err.flatten(),
        correlationId,
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        success: false,
        error: {
          code: ERROR_CODES.DUPLICATE_DOCUMENT,
          message: 'A record with the same unique key already exists.',
          details: err.meta,
          correlationId,
        },
      });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({
        success: false,
        error: {
          code: ERROR_CODES.NOT_FOUND,
          message: 'Requested record was not found.',
          correlationId,
        },
      });
      return;
    }
  }

  const message = err instanceof Error ? err.message : 'Unexpected server error';
  // Detect Postgres trigger messages safely
  if (message.includes('closed financial period')) {
    res.status(409).json({
      success: false,
      error: { code: ERROR_CODES.PERIOD_CLOSED, message, correlationId },
    });
    return;
  }
  if (message.includes('immutable') || message.includes('reversed')) {
    res.status(409).json({
      success: false,
      error: { code: ERROR_CODES.CONFLICT, message, correlationId },
    });
    return;
  }
  if (message.includes('chk_inv_reserved_lte_onhand') || message.includes('chk_inv_qty_non_negative')) {
    res.status(409).json({
      success: false,
      error: { code: ERROR_CODES.INSUFFICIENT_STOCK, message: 'Insufficient available inventory.', correlationId },
    });
    return;
  }

  console.error(`[EnterpriseX API Error] correlationId=${correlationId}:`, err);
  res.status(500).json({
    success: false,
    error: {
      code: ERROR_CODES.INTERNAL_ERROR,
      message: process.env.NODE_ENV === 'production' ? 'An internal server error occurred.' : message,
      correlationId,
    },
  });
}
