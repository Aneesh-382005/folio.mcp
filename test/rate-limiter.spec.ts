import { env } from 'cloudflare:workers';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { rateLimitKey } from '../src/contact-tools';
import { REFILL_MS } from '../src/rate-limiter';

describe('RateLimiter', () => {
  it('admits exactly 3 of 10 concurrent sends from one key', async () => {
    const limiter = env.RATE_LIMITER.getByName('burst');
    const results = await Promise.all(Array.from({ length: 10 }, () => limiter.take()));
    expect(results.filter((retryAt) => retryAt === null)).toHaveLength(3);
  });

  it('keeps keys independent', async () => {
    await Promise.all(Array.from({ length: 3 }, () => env.RATE_LIMITER.getByName('a').take()));
    expect(await env.RATE_LIMITER.getByName('a').take()).not.toBeNull();
    expect(await env.RATE_LIMITER.getByName('b').take()).toBeNull();
  });

  it('refills one send per period and says when the next is due', async () => {
    const limiter = env.RATE_LIMITER.getByName('refill');
    const start = Date.now();
    for (let i = 0; i < 3; i += 1) await limiter.take(start);

    expect(await limiter.take(start + REFILL_MS / 2)).toBe(start + REFILL_MS);
    expect(await limiter.take(start + REFILL_MS)).toBeNull();
    expect(await limiter.take(start + REFILL_MS)).toBe(start + 2 * REFILL_MS);
  });

  it('deletes the bucket when its alarm fires', async () => {
    const limiter = env.RATE_LIMITER.getByName('cleanup');
    await limiter.take();

    expect(await runDurableObjectAlarm(limiter)).toBe(true);
    expect(await runInDurableObject(limiter, (_, state) => state.storage.kv.get('bucket'))).toBeUndefined();
  });
});

describe('rateLimitKey', () => {
  const key = (ip?: string) => rateLimitKey(new Request('https://example.com', { headers: ip ? { 'cf-connecting-ip': ip } : {} }));

  it('keys IPv4 by address and IPv6 by its /64', () => {
    expect(key('203.0.113.7')).toBe('203.0.113.7');
    expect(key('2001:db8:aa:bb::1')).toBe('2001:db8:aa:bb::/64');
    expect(key('2001:0db8:00aa:00bb:1:2:3:4')).toBe('2001:db8:aa:bb::/64');
    expect(key('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(key()).toBe('unknown');
  });
});
