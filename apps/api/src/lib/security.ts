import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { RoleCode } from '@enterprisex/shared';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  orgId: string;
  role: RoleCode;
  sid: string;
  branchId?: string | null;
  departmentId?: string | null;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.jwtAccessSecret, {
    expiresIn: env.jwtAccessTtl as jwt.SignOptions['expiresIn'],
    issuer: 'enterprisex-api',
    audience: 'enterprisex-web',
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.jwtAccessSecret, {
    issuer: 'enterprisex-api',
    audience: 'enterprisex-web',
  }) as AccessTokenPayload;
}

export function generateRefreshToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(48).toString('base64url');
  return { raw, hash: hashToken(raw) };
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function signWebhookPayload(rawBody: string, secret = env.webhookHmacSecret): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyWebhookSignature(rawBody: string, signatureHeader?: string, secret = env.webhookHmacSecret): boolean {
  if (!signatureHeader) return false;
  const expected = signWebhookPayload(rawBody, secret);
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const FORMULA_PREFIX = ['=', '+', '-', '@', '\t', '\r'];
export function sanitizeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return text.length > 0 && FORMULA_PREFIX.includes(text[0]) ? "'" + text : text;
}
