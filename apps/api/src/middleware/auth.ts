import type { Request, Response, NextFunction } from 'express';
import { prisma } from '@enterprisex/database';
import { ERROR_CODES, ROLE_PERMISSIONS, type Permission, type RoleCode } from '@enterprisex/shared';
import { verifyAccessToken } from '../lib/security.js';
import { AppError } from '../lib/errors.js';

export interface AuthContext {
  userId: string;
  email: string;
  fullName: string;
  organizationId: string;
  organizationName: string;
  role: RoleCode;
  permissions: readonly Permission[];
  branchId: string | null;
  departmentId: string | null;
  allowedWarehouseIds: string[];
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      correlationId?: string;
    }
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.ex_access_token as string | undefined;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookieToken;

    if (!token) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Authentication required.');
    }

    const decoded = verifyAccessToken(token);
    const session = await prisma.session.findUnique({ where: { id: decoded.sid } });
    if (!session || session.isRevoked || session.expiresAt < new Date()) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Session expired or revoked.');
    }

    const membership = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId: decoded.orgId, userId: decoded.sub } },
      include: {
        role: true,
        user: { select: { id: true, email: true, fullName: true, isActive: true } },
        organization: { select: { id: true, name: true, isActive: true } },
      },
    });

    if (!membership || !membership.isActive || !membership.user.isActive || !membership.organization.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Organization membership is inactive.');
    }

    const roleCode = membership.role.code as RoleCode;
    req.auth = {
      userId: membership.user.id,
      email: membership.user.email,
      fullName: membership.user.fullName,
      organizationId: membership.organizationId,
      organizationName: membership.organization.name,
      role: roleCode,
      permissions: ROLE_PERMISSIONS[roleCode] ?? [],
      branchId: membership.branchId,
      departmentId: membership.departmentId,
      allowedWarehouseIds: membership.allowedWarehouseIds,
      sessionId: session.id,
    };
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid or expired access token.'));
  }
}

export function requirePermission(...required: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Authentication required.'));
      return;
    }
    const ok = required.every((p) => req.auth!.permissions.includes(p));
    if (!ok) {
      next(new AppError(403, ERROR_CODES.FORBIDDEN, `Missing required permission: ${required.join(', ')}`));
      return;
    }
    next();
  };
}

export function verifyCsrf(req: Request, _res: Response, next: NextFunction): void {
  // Only enforce CSRF on cookie-authenticated state-changing calls; Bearer tokens are immune to CSRF.
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  if (req.headers.authorization?.startsWith('Bearer ')) {
    next();
    return;
  }
  if (req.cookies?.ex_access_token) {
    const cookieCsrf = req.cookies?.ex_csrf as string | undefined;
    const headerCsrf = req.headers['x-csrf-token'] as string | undefined;
    if (!cookieCsrf || !headerCsrf || cookieCsrf !== headerCsrf) {
      next(new AppError(403, ERROR_CODES.CSRF_INVALID, 'Invalid or missing CSRF token.'));
      return;
    }
  }
  next();
}
