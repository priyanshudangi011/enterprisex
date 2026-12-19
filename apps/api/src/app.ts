import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import { prisma } from '@enterprisex/database';
import { env } from './config/env.js';
import { errorHandler } from './lib/errors.js';
import { biAiClient, financeEngineClient } from './lib/serviceClients.js';
import { openApiSpec } from './openapi.js';
import { authRouter } from './routes/auth.routes.js';
import { erpRouter } from './routes/erp.routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || env.corsOrigins.includes(origin) || env.corsOrigins.includes('*')) {
          cb(null, true);
        } else {
          cb(new Error('Origin not allowed by CORS policy'));
        }
      },
      credentials: true,
    })
  );

  // Capture raw body for HMAC webhook verification
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use(cookieParser());

  // Correlation ID middleware
  app.use((req, res, next) => {
    const cid = (req.headers['x-correlation-id'] as string | undefined) || crypto.randomUUID();
    req.correlationId = cid;
    res.setHeader('X-Correlation-Id', cid);
    next();
  });

  // Rate limiting
  const generalLimiter = rateLimit({
    windowMs: env.rateLimitWindowMs,
    max: env.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
  });
  const authLimiter = rateLimit({
    windowMs: env.rateLimitWindowMs,
    max: env.authRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts.' } },
  });

  // OpenAPI & Swagger docs
  app.get('/api/v1/openapi.json', (_req, res) => res.json(openApiSpec));
  app.get('/api/docs', (_req, res) => res.redirect('/api/docs/index.html'));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Health & readiness
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      success: true,
      data: {
        status: 'ok',
        service: 'enterprisex-api',
        version: '1.0.0',
        timestamp: new Date().toISOString(),
        disclaimer: 'Educational ERP — synthetic data only, no real financial transactions.',
      },
    });
  });

  app.get('/api/v1/ready', async (_req, res) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const [finance, biAi] = await Promise.all([financeEngineClient.health(), biAiClient.health()]);
    const allCritical = dbOk;
    res.status(allCritical ? 200 : 503).json({
      success: allCritical,
      data: {
        database: dbOk ? 'ok' : 'error',
        financeEngine: finance.ok ? 'ok' : 'degraded-fallback',
        biAiService: biAi.ok ? 'ok' : 'degraded-fallback',
        redisConfigured: Boolean(env.redisUrl),
      },
    });
  });

  app.use('/api/v1/auth', authLimiter, authRouter);
  app.use('/api/v1', generalLimiter, erpRouter);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'API route not found.' },
    });
  });

  app.use(errorHandler);
  return app;
}
