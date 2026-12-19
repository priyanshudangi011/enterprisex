import { Queue } from 'bullmq';
import { env } from '../config/env.js';

let redisQueue: Queue | null = null;
let redisAvailable = false;

export function getBullQueue(): Queue | null {
  if (!env.redisUrl) return null;
  if (redisQueue) return redisQueue;
  try {
    redisQueue = new Queue('enterprisex-jobs', {
      connection: {
        url: env.redisUrl,
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
      },
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    redisQueue.on('error', () => {
      redisAvailable = false;
    });
    redisAvailable = true;
    return redisQueue;
  } catch {
    redisAvailable = false;
    return null;
  }
}

export async function dispatchBackgroundJob(name: string, payload: Record<string, unknown>): Promise<{ mode: 'bullmq' | 'postgres-outbox-fallback'; jobId?: string }> {
  const q = getBullQueue();
  if (q && redisAvailable) {
    try {
      const job = await q.add(name, payload);
      return { mode: 'bullmq', jobId: String(job.id) };
    } catch {
      redisAvailable = false;
    }
  }
  return { mode: 'postgres-outbox-fallback' };
}
