import 'dotenv/config';

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.API_PORT || process.env.PORT || 4080),
  host: process.env.API_HOST || '0.0.0.0',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3080')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  cookieSameSite: (process.env.COOKIE_SAME_SITE || 'lax') as 'lax' | 'strict' | 'none',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev_enterprisex_access_secret_min_32_chars_0001',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev_enterprisex_refresh_secret_min_32_chars_0002',
  jwtAccessTtl: process.env.JWT_ACCESS_TTL || '15m',
  jwtRefreshTtlDays: Number(process.env.JWT_REFRESH_TTL_DAYS || 7),
  csrfSecret: process.env.CSRF_SECRET || 'dev_enterprisex_csrf_secret_min_32_chars_0003',
  serviceAuthSecret: process.env.SERVICE_AUTH_SECRET || 'change_me_internal_service_secret_min_32_chars_0004',
  webhookHmacSecret: process.env.WEBHOOK_HMAC_SECRET || 'change_me_webhook_hmac_secret_min_32_characters_0005',
  financeEngineUrl: (process.env.FINANCE_ENGINE_URL || 'http://localhost:8081').replace(/\/$/, ''),
  biAiServiceUrl: (process.env.BI_AI_SERVICE_URL || 'http://localhost:8082').replace(/\/$/, ''),
  redisUrl: process.env.REDIS_URL || '',
  aiEnabled: (process.env.AI_ENABLED || 'true').toLowerCase() === 'true',
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 300),
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
};
