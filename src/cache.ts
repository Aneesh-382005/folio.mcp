import { waitUntil } from 'cloudflare:workers';
import { metric } from './metrics';

type CacheEntry<T> = { value: T; freshUntil: number };

const STALE_SECONDS = 24 * 60 * 60;

export async function withCache<T>(
  kv: KVNamespace | undefined,
  key: string,
  freshSeconds: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const started = Date.now();
  const scope = key.split(':')[1] ?? key;
  let entry: CacheEntry<T> | null = null;

  if (kv) {
    try {
      const parsed = JSON.parse((await kv.get(key)) ?? 'null');
      if (typeof parsed?.freshUntil === 'number') entry = parsed;
    } catch (err) {
      console.warn('[cache] GET failed', key, err);
    }
  }

  const refresh = async () => {
    const value = await fetcher();
    const fresh: CacheEntry<T> = { value, freshUntil: Date.now() + freshSeconds * 1000 };
    await kv?.put(key, JSON.stringify(fresh), { expirationTtl: STALE_SECONDS }).catch((err) => console.warn('[cache] PUT failed', key, err));
    return value;
  };

  if (entry && Date.now() < entry.freshUntil) {
    metric({ event: 'cache', name: scope, status: 'hit', ms: Date.now() - started });
    return entry.value;
  }

  if (entry) {
    waitUntil(refresh().catch((err) => console.warn('[cache] background refresh failed', key, err)));
    metric({ event: 'cache', name: scope, status: 'stale', ms: Date.now() - started });
    return entry.value;
  }

  const value = await refresh();
  metric({ event: 'cache', name: scope, status: 'miss', ms: Date.now() - started });
  return value;
}

type EtagEntry<T> = {
  etag: string;
  body: T;
  freshUntil: number;
};

// Entries are kept in KV well past freshUntil so a stale request can still revalidate via If-None-Match.
const REVALIDATION_WINDOW_MULTIPLIER = 8;

// Like withCache, but revalidates stale entries via ETag/If-None-Match instead of always re-fetching.
export async function fetchWithEtagCache(
  kv: KVNamespace | undefined,
  key: string,
  ttlSeconds: number,
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  if (!kv) return fetchFn(url, init);

  const cached = await kv.get(key).then(
    (raw) => (raw ? (JSON.parse(raw) as EtagEntry<string>) : null),
    (err) => { console.warn('[cache] GET failed', key, err); return null; }
  );

  if (cached && Date.now() < cached.freshUntil) {
    return new Response(cached.body, { status: 200 });
  }

  const headers = new Headers(init.headers);
  if (cached) headers.set('If-None-Match', cached.etag);

  const response = await fetchFn(url, { ...init, headers });

  if (response.status === 304 && cached) {
    await putEtagEntry(kv, key, { ...cached, freshUntil: Date.now() + ttlSeconds * 1000 });
    return new Response(cached.body, { status: 200 });
  }

  if (!response.ok) return response;

  const etag = response.headers.get('ETag');
  const body = await response.text();

  if (etag) {
    await putEtagEntry(kv, key, { etag, body, freshUntil: Date.now() + ttlSeconds * 1000 });
  }

  return new Response(body, { status: 200 });
}

async function putEtagEntry(kv: KVNamespace, key: string, entry: EtagEntry<string>) {
  const remainingFreshSeconds = Math.max(1, Math.round((entry.freshUntil - Date.now()) / 1000));
  try {
    await kv.put(key, JSON.stringify(entry), { expirationTtl: remainingFreshSeconds * REVALIDATION_WINDOW_MULTIPLIER });
  } catch {
    console.warn('[cache] PUT failed', key);
  }
}
