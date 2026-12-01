import { DurableObject } from 'cloudflare:workers';

export const BUCKET_CAPACITY = 3;
export const REFILL_MS = 8 * 60 * 60 * 1000;

type Bucket = { tokens: number; updatedAt: number };

export class RateLimiter extends DurableObject {
  // Returns when the next send is allowed, or null if this one is. Nothing but storage is awaited
  // before the write, so concurrent calls to the same instance cannot interleave.
  async take(now = Date.now()): Promise<number | null> {
    const bucket = this.ctx.storage.kv.get<Bucket>('bucket') ?? { tokens: BUCKET_CAPACITY, updatedAt: now };
    const tokens = Math.min(BUCKET_CAPACITY, bucket.tokens + (now - bucket.updatedAt) / REFILL_MS);
    if (tokens < 1) return Math.ceil(now + (1 - tokens) * REFILL_MS);

    this.ctx.storage.kv.put('bucket', { tokens: tokens - 1, updatedAt: now });
    await this.ctx.storage.setAlarm(now + BUCKET_CAPACITY * REFILL_MS);
    return null;
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
