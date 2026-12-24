import { getCorsHeaders } from '@/api/cors';
import { SnapshotCache } from '@/api/archive/snapshot-cache';
import { ArchiveFetchError } from '@/api/archive/public-fetch';
import { validateArchiveUrl } from '@/api/archive/url-validation';
import { clientIp, RateLimiter } from '@/api/rate-limit';
import { dirname, join } from 'node:path';
import type { ArenaChannel, ArenaLookupPage, ArenaPerson, ArenaUrlBlock } from '@/src/lib/arena-types';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type JsonObject = Record<string, unknown>;
const PAGE_SIZE = 12;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

class UpstreamError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null = null) {
    super(`Are.na returned ${status}`);
  }
}

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

function pageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function sameSource(source: unknown, url: string): boolean {
  const bare = (value: string) => {
    const parsed = new URL(value);
    parsed.pathname = parsed.pathname.replace(/\/$/, '');
    return parsed.href;
  };
  const candidate = pageUrl(source);
  return !!candidate && bare(candidate) === bare(url);
}

const text = (value: unknown, limit = 2000): string | undefined =>
  typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;

function person(value: unknown): ArenaPerson | undefined {
  const item = object(value);
  const slug = text(item.slug, 256);
  const name = text(item.name || item.full_name || item.username, 160);
  return slug && name ? { slug, name } : undefined;
}

function preview(value: unknown): string | undefined {
  const image = object(value);
  for (const size of ['thumb', 'display', 'square']) {
    const url = pageUrl(object(image[size]).url);
    if (!url) continue;
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && !parsed.port &&
        ['images.are.na', 'd2w9rnfcy7mm78.cloudfront.net'].includes(parsed.hostname)) return url;
  }
}

async function arenaJson(path: string, signal: AbortSignal, fetcher: Fetcher): Promise<JsonObject> {
  const response = await fetcher(`https://api.are.na/${path}`, {
    signal, redirect: 'error',
    headers: { Accept: 'application/json', 'User-Agent': 'HenryInk/0.0.11 (+https://henry.ink)' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new UpstreamError(response.status, response.headers.get('Retry-After'));
  }
  if (!response.body) throw new Error('Missing Are.na response');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw new Error('Are.na response too large');
      chunks.push(value);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid Are.na response');
    return parsed as JsonObject;
  } finally { await reader.cancel().catch(() => {}); }
}

function channel(value: unknown): ArenaChannel | null {
  const item = object(value);
  if (typeof item.slug !== 'string' || !item.slug || typeof item.title !== 'string' ||
      !['public', 'closed'].includes(String(item.visibility)) || item.state !== 'available') return null;
  const owner = person(item.owner);
  const description = text(object(item.description).plain);
  const blockCount = object(item.counts).blocks;
  return {
    slug: item.slug.slice(0, 256), title: item.title.slice(0, 512), visibility: item.visibility as ArenaChannel['visibility'],
    ...(owner ? { owner } : {}), ...(description ? { description } : {}),
    ...(Number.isSafeInteger(blockCount) && Number(blockCount) >= 0 ? { blockCount: Number(blockCount) } : {}),
  };
}

type ArenaChannels = Extract<ArenaUrlBlock['channels'], { state: 'ready' }>;

async function blockChannels(id: number, signal: AbortSignal, fetcher: Fetcher): Promise<ArenaChannels> {
  const result = await arenaJson(`v3/blocks/${id}/connections?per=${PAGE_SIZE}&page=1`, signal, fetcher);
  if (!Array.isArray(result.data)) throw new Error('Missing Are.na channels');
  return {
    state: 'ready', items: result.data.slice(0, PAGE_SIZE).map(channel).filter((item): item is ArenaChannel => !!item),
    hasMore: object(result.meta).has_more_pages === true,
  };
}

const logFailure = (what: string, error: unknown) =>
  console.error(what, error instanceof UpstreamError ? error.status : error instanceof Error ? error.name : 'unknown');

async function lookup(url: string, page: number, fetcher: Fetcher,
  channelsFor: (id: number, create: () => Promise<ArenaChannels>) => Promise<ArenaChannels>): Promise<ArenaLookupPage> {
  const signal = AbortSignal.timeout(12_000);
  // General v2 search remains public. Its results also include mentions, so only
  // a matching source URL is evidence that the page itself was saved.
  const params = new URLSearchParams({ q: url, per: String(PAGE_SIZE), page: String(page) });
  const result = await arenaJson(`v2/search?${params}`, signal, fetcher);
  if (!Array.isArray(result.blocks)) throw new Error('Missing Are.na search results');
  const blocks: ArenaUrlBlock[] = [];
  const seen = new Set<number>();
  for (const value of result.blocks.slice(0, PAGE_SIZE)) {
    const block = object(value);
    if (!Number.isSafeInteger(block.id) || Number(block.id) <= 0 || seen.has(Number(block.id)) ||
        !sameSource(object(block.source).url, url)) continue;
    seen.add(Number(block.id));
    const sourceTitle = text(object(block.source).title, 512);
    const previewUrl = preview(block.image);
    const creator = person(block.user);
    const createdAt = typeof block.created_at === 'string' && Number.isFinite(Date.parse(block.created_at))
      ? new Date(block.created_at).toISOString() : undefined;
    const excerpt = text(block.class === 'Text' ? block.content || block.description : block.description);
    blocks.push({
      id: Number(block.id), title: text(block.title, 512) || sourceTitle || 'Saved page',
      kind: ['Link', 'Text', 'Image', 'Media', 'Attachment'].includes(String(block.class)) ? block.class as ArenaUrlBlock['kind'] : 'Block',
      ...(sourceTitle ? { sourceTitle } : {}), ...(previewUrl ? { previewUrl } : {}),
      ...(creator ? { creator } : {}), ...(createdAt ? { createdAt } : {}),
      ...(excerpt && !sameSource(excerpt, url) ? { excerpt } : {}),
      channels: { state: 'error' },
    });
  }
  let next = 0;
  // Bound the fan-out even when every result is a copy of the saved page.
  await Promise.all(Array.from({ length: Math.min(3, blocks.length) }, async () => {
    while (next < blocks.length) {
      const block = blocks[next++];
      try {
        block.channels = await channelsFor(block.id, () => blockChannels(block.id, signal, fetcher));
      } catch (error) { logFailure('Are.na channel lookup failed:', error); }
    }
  }));
  return { blocks, nextPage: page < 1000 && Number(result.total_pages) > page ? page + 1 : null };
}

const isLookupPage = (value: unknown): value is ArenaLookupPage => {
  const page = object(value);
  return Array.isArray(page.blocks) && (page.nextPage === null || Number.isSafeInteger(page.nextPage));
};

// Saves change slowly. Serve the shared copy for an hour, then keep serving it
// while one reader's visit refreshes it in the background, never past a day.
const FRESH_MS = 60 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;

export function createArenaLookupRoute(fetcher: Fetcher = fetch, persistPath?: string) {
  const readLimiter = new RateLimiter(30, 5);
  const upstreamLimiter = new RateLimiter(6, 0.5);
  const cache = new SnapshotCache<ArenaLookupPage>({
    maxEntries: 500, maxBytes: 16 * 1024 * 1024, ttlMs: FRESH_MS, staleWhileRevalidateMs: KEEP_MS - FRESH_MS,
    concurrency: 2, maxPending: 4,
    shouldCache: value => value.blocks.every(block => block.channels.state === 'ready'),
    ...(persistPath ? { persistence: { path: persistPath, maxEntries: 5000, maxBytes: 64 * 1024 * 1024, validate: isLookupPage } } : {}),
  });
  // A page with one failed block is not kept, so keep the blocks that did succeed.
  const channels = new SnapshotCache<ArenaChannels>({
    maxEntries: 500, maxBytes: 16 * 1024 * 1024, ttlMs: FRESH_MS, staleWhileRevalidateMs: KEEP_MS - FRESH_MS,
    concurrency: 6, maxPending: 48,
  });
  return async (request: Request): Promise<Response> => {
    const headers = { ...getCorsHeaders(request.headers.get('Origin') || ''), 'Cache-Control': 'no-store' };
    const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { ...headers, ...extra } });
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    if (request.signal.aborted) return json({ error: 'Request cancelled' }, 499);
    const ip = clientIp(request);
    if (!readLimiter.consume(ip)) return json({ error: 'Too many requests' }, 429, { 'Retry-After': '1' });
    const params = new URL(request.url).searchParams;
    const input = params.get('url') || '';
    const url = pageUrl(input);
    const page = Number(params.get('page') ?? '1');
    if (!url || validateArchiveUrl(input) || !Number.isSafeInteger(page) || page < 1 || page > 1000) return json({ error: 'A public HTTP(S) URL and valid page are required' }, 400);
    const isRefresh = params.get('refresh') === '1';
    const admitUpstream = () => {
      if (!upstreamLimiter.consume(ip)) throw new ArchiveFetchError('Too many upstream lookups', 429);
    };
    if (isRefresh && !upstreamLimiter.consume(ip)) return json({ error: 'Too many refresh requests' }, 429, { 'Retry-After': '2' });
    try {
      const key = JSON.stringify(['arena-v1', url, page]);
      const create = () => lookup(url, page, fetcher, (id, read) =>
        isRefresh ? channels.refresh(String(id), read) : channels.getOrCreate(String(id), read));
      return json(await (isRefresh ? cache.refresh(key, create) : cache.getOrCreate(key, create, admitUpstream)));
    } catch (error) {
      if (!(error instanceof ArchiveFetchError)) logFailure('Are.na search failed:', error);
      const limited = error instanceof UpstreamError && error.status === 429 || error instanceof ArchiveFetchError && error.status === 429;
      const retry = error instanceof UpstreamError ? Number(error.retryAfter) : (error instanceof ArchiveFetchError && error.status === 429 ? 2 : NaN);
      return json({ error: 'Couldn’t load Are.na saves.' }, limited ? 429 : 502,
        limited ? { 'Retry-After': String(Number.isFinite(retry) && retry > 0 ? Math.min(Math.ceil(retry), 60) : 30) } : {});
    }
  };
}

// Kept beside the article cache, in the API's one writable state directory.
export const arenaLookupRoute = createArenaLookupRoute(fetch,
  join(dirname(process.env.ARCHIVE_CACHE_PATH || 'archive-snapshots.db'), 'arena-lookups.db'));
