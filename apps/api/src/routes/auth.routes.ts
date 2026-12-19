import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '@enterprisex/database';
import { ERROR_CODES, LoginSchema, RefreshSchema, ROLE_PERMISSIONS, type RoleCode } from '@enterprisex/shared';
import { asyncHandler, AppError } from '../lib/errors.js';
import { generateCsrfToken, generateRefreshToken, hashToken, signAccessToken } from '../lib/security.js';
import { writeAuditLog } from '../lib/audit.js';
import { authenticate } from '../middleware/auth.js';
import { env } from '../config/env.js';

export const authRouter = Router();

function setAuthCookies(res: import('express').Response, accessToken: string, refreshToken: string, csrfToken: string) {
  const base = {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/',
  };
  res.cookie('ex_access_token', accessToken, { ...base, maxAge: 15 * 60 * 1000 });
  res.cookie('ex_refresh_token', refreshToken, { ...base, maxAge: env.jwtRefreshTtlDays * 86400000 });
  // CSRF double-submit cookie must be readable by the frontend JS
  res.cookie('ex_csrf', csrfToken, {
    httpOnly: false,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/',
    maxAge: env.jwtRefreshTtlDays * 86400000,
  });
}

authRouter.post(
  ['/login', '/demo-login'],
  asyncHandler(async (req, res) => {
    const demo = req.path === '/demo-login';
    if (demo && (process.env.PUBLIC_DEMO_LOGIN ?? String(!env.isProd)) !== 'true') {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Synthetic evaluator sign-in is unavailable.');
    }
    const parsed = demo ? {
      email: process.env.DEMO_EVALUATOR_EMAIL || 'evaluator@meridian.example.com',
      password: process.env.DEMO_EVALUATOR_PASSWORD || 'ChangeMe_Eval2026!',
      organizationSlug: 'meridian-industrial',
    } : LoginSchema.parse(req.body);
    const user = await prisma.user.findUnique({
      where: { email: parsed.email },
      include: {
        memberships: {
          where: { isActive: true },
          include: { role: true, organization: true, branch: true, department: true },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid email or password.');
    }

    const ok = await bcrypt.compare(parsed.password, user.passwordHash);
    if (!ok) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid email or password.');
    }

    const membership = parsed.organizationSlug
      ? user.memberships.find((m) => m.organization.slug === parsed.organizationSlug)
      : user.memberships.find((m) => m.isDefault) ?? user.memberships[0];

    if (!membership || (demo && membership.role.code !== 'EVALUATOR_DEMO')) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'No active organization membership found.');
    }

    const expiresAt = new Date(Date.now() + env.jwtRefreshTtlDays * 86400000);
    const session = await prisma.session.create({
      data: {
        userId: user.id,
        organizationId: membership.organizationId,
        userAgent: req.headers['user-agent']?.slice(0, 200) ?? null,
        ipAddress: req.ip ?? null,
        expiresAt,
      },
    });

    const familyId = crypto.randomUUID();
    const { raw: rawRefresh, hash: refreshHash } = generateRefreshToken();
    await prisma.refreshToken.create({
      data: {
        sessionId: session.id,
        userId: user.id,
        tokenHash: refreshHash,
        familyId,
        expiresAt,
      },
    });

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    const roleCode = membership.role.code as RoleCode;
    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      orgId: membership.organizationId,
      role: roleCode,
      sid: session.id,
      branchId: membership.branchId,
      departmentId: membership.departmentId,
    });
    const csrfToken = generateCsrfToken();
    setAuthCookies(res, accessToken, rawRefresh, csrfToken);

    await writeAuditLog(prisma, {
      organizationId: membership.organizationId,
      actorId: user.id,
      actorRole: roleCode,
      action: 'AUTH_LOGIN',
      entityType: 'SESSION',
      entityId: session.id,
      ipAddress: req.ip ?? null,
      correlationId: req.correlationId,
    });

    res.json({
      success: true,
      data: {
        accessToken,
        csrfToken,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          jobTitle: user.jobTitle,
          role: roleCode,
          permissions: ROLE_PERMISSIONS[roleCode] ?? [],
          organization: {
            id: membership.organization.id,
            slug: membership.organization.slug,
            name: membership.organization.name,
            currencyCode: membership.organization.currencyCode,
          },
          branch: membership.branch ? { id: membership.branch.id, code: membership.branch.code, name: membership.branch.name } : null,
          department: membership.department ? { id: membership.department.id, code: membership.department.code, name: membership.department.name } : null,
          allowedWarehouseIds: membership.allowedWarehouseIds,
        },
      },
    });
  })
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const body = RefreshSchema.parse(req.body ?? {});
    const raw = (req.cookies?.ex_refresh_token as string | undefined) ?? body.refreshToken;
    if (!raw) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Refresh token missing.');
    }

    const tokenHash = hashToken(raw);
    const record = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { session: true },
    });

    if (!record || record.expiresAt < new Date()) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid or expired refresh token.');
    }

    // Reuse detection: if an already-used token is presented, revoke entire token family & session!
    if (record.isUsed || record.isRevoked || record.session.isRevoked) {
      await prisma.$transaction([
        prisma.refreshToken.updateMany({ where: { familyId: record.familyId }, data: { isRevoked: true } }),
        prisma.session.update({
          where: { id: record.sessionId },
          data: { isRevoked: true, revokedAt: new Date(), revokedReason: 'REFRESH_TOKEN_REUSE_DETECTED' },
        }),
      ]);
      await writeAuditLog(prisma, {
        organizationId: record.session.organizationId,
        actorId: record.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        entityType: 'SESSION',
        entityId: record.sessionId,
      });
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Refresh token reuse detected. Session has been revoked.');
    }

    const membership = await prisma.membership.findUnique({
      where: { organizationId_userId: { organizationId: record.session.organizationId, userId: record.userId } },
      include: { role: true, user: true },
    });
    if (!membership || !membership.isActive) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Membership inactive.');
    }

    const { raw: newRaw, hash: newHash } = generateRefreshToken();
    const newExpires = new Date(Date.now() + env.jwtRefreshTtlDays * 86400000);

    const created = await prisma.$transaction(async (tx) => {
      const nextTok = await tx.refreshToken.create({
        data: {
          sessionId: record.sessionId,
          userId: record.userId,
          tokenHash: newHash,
          familyId: record.familyId,
          expiresAt: newExpires,
        },
      });
      await tx.refreshToken.update({
        where: { id: record.id },
        data: { isUsed: true, usedAt: new Date(), replacedById: nextTok.id },
      });
      return nextTok;
    });

    const roleCode = membership.role.code as RoleCode;
    const accessToken = signAccessToken({
      sub: membership.userId,
      email: membership.user.email,
      orgId: membership.organizationId,
      role: roleCode,
      sid: record.sessionId,
      branchId: membership.branchId,
      departmentId: membership.departmentId,
    });
    const csrfToken = generateCsrfToken();
    setAuthCookies(res, accessToken, newRaw, csrfToken);

    res.json({
      success: true,
      data: { accessToken, csrfToken, tokenId: created.id },
    });
  })
);

authRouter.post(
  '/logout',
  authenticate,
  asyncHandler(async (req, res) => {
    if (req.auth) {
      await prisma.$transaction([
        prisma.session.update({
          where: { id: req.auth.sessionId },
          data: { isRevoked: true, revokedAt: new Date(), revokedReason: 'USER_LOGOUT' },
        }),
        prisma.refreshToken.updateMany({ where: { sessionId: req.auth.sessionId }, data: { isRevoked: true } }),
      ]);
      await writeAuditLog(prisma, {
        organizationId: req.auth.organizationId,
        actorId: req.auth.userId,
        actorRole: req.auth.role,
        action: 'AUTH_LOGOUT',
        entityType: 'SESSION',
        entityId: req.auth.sessionId,
      });
    }
    res.clearCookie('ex_access_token');
    res.clearCookie('ex_refresh_token');
    res.clearCookie('ex_csrf');
    res.json({ success: true, data: { loggedOut: true } });
  })
);

authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const [org, branch, department, warehouses, unreadNotifications] = await Promise.all([
      prisma.organization.findUnique({ where: { id: auth.organizationId }, select: { id: true, slug: true, name: true, currencyCode: true, settings: true } }),
      auth.branchId ? prisma.branch.findUnique({ where: { id: auth.branchId }, select: { id: true, code: true, name: true } }) : null,
      auth.departmentId ? prisma.department.findUnique({ where: { id: auth.departmentId }, select: { id: true, code: true, name: true } }) : null,
      prisma.warehouse.findMany({ where: { organizationId: auth.organizationId, isActive: true }, select: { id: true, code: true, name: true, branchId: true } }),
      prisma.notification.count({ where: { userId: auth.userId, isRead: false } }),
    ]);

    res.json({
      success: true,
      data: {
        id: auth.userId,
        email: auth.email,
        fullName: auth.fullName,
        role: auth.role,
        permissions: auth.permissions,
        organization: org,
        branch,
        department,
        warehouses,
        allowedWarehouseIds: auth.allowedWarehouseIds,
        unreadNotifications,
      },
    });
  })
);
