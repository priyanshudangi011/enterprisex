import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { sanitizeCsvCell, signWebhookPayload, verifyWebhookSignature, generateRefreshToken, hashToken } from '../lib/security.js';
import { makeDocNumber } from '../modules/accounting/accounting.service.js';

describe('EnterpriseX API unit tests', () => {
  const app = createApp();

  it('returns healthy status from GET /api/v1/health with correlation id', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.service).toBe('enterprisex-api');
    expect(res.headers['x-correlation-id']).toBeTruthy();
  });

  it('serves OpenAPI 3.1 specification at /api/v1/openapi.json', async () => {
    const res = await request(app).get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/purchase-orders']).toBeTruthy();
    expect(res.body.paths['/accounting/journals']).toBeTruthy();
  });

  it('serves Swagger through a stable URL with relative assets', async () => {
    const entry = await request(app).get('/api/docs').redirects(1);
    expect(entry.status).toBe(200);
    expect(entry.text).toContain('swagger-ui.css');
    expect((await request(app).get('/api/docs/swagger-ui.css')).status).toBe(200);
  });

  it('rejects unauthenticated requests to protected routes', async () => {
    const res = await request(app).get('/api/v1/dashboard/summary');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('verifies HMAC-SHA256 webhook signatures securely', () => {
    const body = JSON.stringify({ eventId: 'evt-1', amount: '100.00' });
    const sig = signWebhookPayload(body, 'test-secret-123');
    expect(verifyWebhookSignature(body, sig, 'test-secret-123')).toBe(true);
    expect(verifyWebhookSignature(body, sig, 'wrong-secret')).toBe(false);
    expect(verifyWebhookSignature(body + 'x', sig, 'test-secret-123')).toBe(false);
  });

  it('sanitizes CSV formula injection prefixes', () => {
    expect(sanitizeCsvCell('=CMD|calc')).toBe("'=CMD|calc");
    expect(sanitizeCsvCell('+123')).toBe("'+123");
    expect(sanitizeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeCsvCell('Normal text')).toBe('Normal text');
  });

  it('generates hashed refresh tokens & unique document numbers', () => {
    const t = generateRefreshToken();
    expect(hashToken(t.raw)).toBe(t.hash);
    expect(t.raw).not.toBe(t.hash);
    expect(makeDocNumber('PO')).toMatch(/^PO-\d{4}-[0-9A-F]{6}$/);
  });
});
