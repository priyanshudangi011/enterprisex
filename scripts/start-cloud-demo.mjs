import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

for (const key of ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET',
  'CSRF_SECRET', 'SERVICE_AUTH_SECRET', 'WEBHOOK_HMAC_SECRET', 'SEED_DEFAULT_PASSWORD', 'DEMO_EVALUATOR_PASSWORD']) {
  if (!process.env[key]) throw new Error(`Missing required deployment variable ${key}`);
}

const origin = new URL(process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL);
if (origin.protocol !== 'https:') throw new Error('PUBLIC_ORIGIN must use HTTPS');
const env = {
  ...process.env,
  COOKIE_SECURE: 'true',
  CORS_ORIGINS: origin.origin,
  API_HOST: '127.0.0.1',
  API_PORT: '4080',
  FINANCE_ENGINE_URL: 'http://127.0.0.1:8081',
  BI_AI_SERVICE_URL: 'http://127.0.0.1:8082',
  REQUIRE_SERVICE_AUTH: 'true',
  AI_PROVIDER: 'mock',
  PUBLIC_DEMO_LOGIN: 'true',
  WORKER_POLL_MS: process.env.WORKER_POLL_MS || '30000',
};

function processExit(child) {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

async function run(command, args, commandEnv = env) {
  const code = await processExit(spawn(command, args, { env: commandEnv, stdio: 'inherit' }));
  if (code !== 0) throw new Error('Database initialization failed');
}

const migrationUrl = process.env.MIGRATION_DATABASE_URL || env.DATABASE_URL;
await run('npm', ['run', 'db:migrate'], { ...env, DATABASE_URL: migrationUrl });
const { prisma } = await import('@enterprisex/database');
try {
  const initialized = await prisma.auditLog.findFirst({ where: {
    action: 'SYSTEM_SEED_INITIALIZED',
    organization: { slug: 'meridian-industrial' },
  } });
  if (!initialized) await run('npm', ['run', 'db:seed']);
} finally {
  await prisma.$disconnect();
}

function pythonService(directory, port, publicPrefix) {
  return spawn('/opt/venv/bin/python', ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port),
    '--root-path', publicPrefix],
    { cwd: directory, env, stdio: 'inherit' });
}

const children = [
  pythonService('services/finance-engine', 8081, '/services/finance'),
  pythonService('services/business-intelligence', 8082, '/services/bi'),
  spawn('node', ['apps/api/dist/server.js'], { env, stdio: 'inherit' }),
  spawn('node', ['apps/api/dist/worker.js'], { env, stdio: 'inherit' }),
  spawn('node', ['frontend/apps/web/server.js'], {
    env: { ...env, HOSTNAME: '0.0.0.0', PORT: process.env.PORT || '10000' },
    stdio: 'inherit',
  }),
];
const exits = children.map(processExit);
const interrupted = new Promise((resolve) => {
  process.once('SIGINT', () => resolve(0));
  process.once('SIGTERM', () => resolve(0));
});
const status = await Promise.race([interrupted, ...exits]).catch(() => 1);
for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
await Promise.race([Promise.allSettled(exits), delay(8000)]);
for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
process.exitCode = status;
