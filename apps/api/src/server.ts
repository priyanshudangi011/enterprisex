import { prisma } from '@enterprisex/database';
import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();
const server = app.listen(env.port, env.host, () => {
  console.log(`EnterpriseX API listening on http://${env.host}:${env.port} (env=${env.nodeEnv})`);
  console.log(`Swagger UI available at http://localhost:${env.port}/api/docs`);
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}. Gracefully shutting down EnterpriseX API...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
