import type { ArchiveResponse, ArchiveResult } from "@/api/archive/processor";
import { articlePage, articlePageHeaders } from "@/api/archive/article-page";
import { createArchive } from "@/api/archive/service";
import { getCorsHeaders } from "@/api/cors";
import { validateArchiveUrl } from "@/api/archive/url-validation";
import { clientIp, RateLimiter } from "@/api/rate-limit";
import { ArchiveFetchError, fetchPublicResource, type PublicFetcher } from "@/api/archive/public-fetch";
import { MAX_ASSET_BYTES, validateAsset } from "@/api/archive/asset-validation";
import { SnapshotCache } from "@/api/archive/snapshot-cache";
import { assetKey, isSignedAsset } from "@/api/archive/asset-signature";

const archiveReadLimiter = new RateLimiter(30, 5);
const archiveCaptureLimiter = new RateLimiter(6, 0.5);
const assetLimiter = new RateLimiter(600, 50);
const MAX_CAPTURES_PER_CLIENT = 3;

export type { ArchiveResponse };

function errorResponse(error: unknown, cors: Record<string, string>, retryAfter = 2): Response {
  const known = error instanceof ArchiveFetchError;
  return Response.json({ error: known ? error.message : "Upstream fetch failed" }, {
    status: known ? error.status : 502,
    headers: { ...cors, "Cache-Control": "no-store", ...(known && error.status === 429 ? { "Retry-After": String(retryAfter) } : {}) },
  });
}


type Send = (archive: ArchiveResult, headers: Record<string, string>) => Response;
const asData: Send = (archive, headers) => Response.json(archive, { headers });
const asPage: Send = (archive, headers) => new Response(articlePage(archive), { headers: { ...headers, ...articlePageHeaders() } });

const capturing = new Map<string, number>();

export function createArchiveHandler(service: typeof createArchive = createArchive, send: Send = asData) {
  return async (req: Request): Promise<Response> => {
    const cors = getCorsHeaders(req.headers.get("Origin") || "");
    if (req.signal.aborted) return errorResponse(new ArchiveFetchError('Archive request cancelled', 499), cors);
    const ip = clientIp(req);
    if (!archiveReadLimiter.consume(ip)) return errorResponse(new ArchiveFetchError("Too many requests", 429), cors, 1);
    try {
      const requestUrl = new URL(req.url);
      const url = requestUrl.searchParams.get("url");
      if (!url) return errorResponse(new ArchiveFetchError("Missing url parameter", 400), cors);
      const error = validateArchiveUrl(url);
      if (error) return errorResponse(new ArchiveFetchError(error, 403), cors);
      const archive = await service(url, () => {
        const active = capturing.get(ip) ?? 0;
        if (active >= MAX_CAPTURES_PER_CLIENT || !archiveCaptureLimiter.consume(ip)) throw new ArchiveFetchError('Too many captures', 429);
        capturing.set(ip, active + 1);
        return () => {
          const remaining = capturing.get(ip)! - 1;
          if (remaining) capturing.set(ip, remaining);
          else capturing.delete(ip);
        };
      }, req.signal);
      const parsedTarget = new URL(url);
      const headers: Record<string, string> = {
        ...cors,
        "Cache-Control": parsedTarget.search ? "no-store" : "private, max-age=120, stale-while-revalidate=300",
        "Cloudflare-CDN-Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        // This is someone else's page: search engines should index the original.
        "X-Robots-Tag": "noindex",
        // URL.href is ASCII with <, > and whitespace percent-encoded, so it is header-safe.
        Link: `<${parsedTarget.href}>; rel="canonical"`,
      };
      return send(archive, headers);
    } catch (error) { return errorResponse(error, cors, 2); }
  };
}

export const articlePageRoute = createArchiveHandler(createArchive, asPage);
export const createArchiveRoute = createArchiveHandler();

const ASSET_CACHE_TTL = 15 * 60 * 1000;

function canCacheAsset(headers: Headers, now: number): boolean {
  const control = headers.get("cache-control") || "";
  if (headers.has("set-cookie") || /(?:^|,)\s*(?:private|no-store|no-cache)\b/i.test(control)
    || /no-cache/i.test(headers.get("pragma") || "") || headers.get("vary")?.split(",").some(value => value.trim() === "*")) return false;
  const age = headers.get("age");
  if (age !== null && !/^\d+$/.test(age)) return false;
  const date = headers.get("date");
  const dateMs = date === null ? now : Date.parse(date);
  if (!Number.isFinite(dateMs)) return false;
  const elapsed = Math.max(Number(age || 0) * 1000, now - dateMs, 0);
  const lifetimes: number[] = [];
  for (const directive of control.split(",")) {
    if (!/^\s*(?:s-maxage|max-age)\b/i.test(directive)) continue;
    const match = /^\s*(?:s-maxage|max-age)\s*=\s*(?:"(\d+)"|(\d+))\s*$/i.exec(directive);
    if (!match) return false;
    const lifetime = Number(match[1] || match[2]) * 1000;
    if (!Number.isFinite(lifetime)) return false;
    lifetimes.push(lifetime);
  }
  if (headers.has("expires")) {
    const expires = Date.parse(headers.get("expires")!);
    if (!Number.isFinite(expires)) return false;
    lifetimes.push(expires - dateMs);
  }
  // Use a bounded heuristic only when upstream specifies no freshness lifetime.
  // Skip explicit short freshness instead of adding revalidation or variable TTLs.
  return !lifetimes.length || Math.min(...lifetimes) - elapsed >= ASSET_CACHE_TTL;
}

interface DeliveredAsset {
  body: Buffer;
  contentType: string;
  expiresAt: number;
  cacheable: boolean;
}

export function createAssetProxyHandler(
  fetcher: PublicFetcher = fetchPublicResource,
  { now = Date.now, concurrency = 16, maxPending = 512 }: { now?: () => number; concurrency?: number; maxPending?: number } = {},
) {
  const cache = new SnapshotCache<DeliveredAsset>({
    maxEntries: 128, maxBytes: 32 * 1024 * 1024, ttlMs: ASSET_CACHE_TTL,
    concurrency, maxPending, now,
    size: value => value.body.length + Buffer.byteLength(value.contentType),
    shouldCache: value => value.cacheable,
  });
  return async (req: Request): Promise<Response> => {
    const cors = getCorsHeaders(req.headers.get("Origin") || "");
    if (req.signal.aborted) return errorResponse(new ArchiveFetchError("Asset request cancelled", 499), cors);
    if (!assetLimiter.consume(clientIp(req))) return errorResponse(new ArchiveFetchError("Too many requests", 429), cors);
    try {
      const input = new URL(req.url).searchParams.get("url");
      if (!input) throw new ArchiveFetchError("Missing asset URL parameter", 400);
      const error = validateArchiveUrl(input);
      if (error) throw new ArchiveFetchError(error, 403);
      const key = assetKey(input);
      // Checked before the cache and the queue: only addresses this service
      // wrote into a cleaned page are ever fetched or served.
      if (!isSignedAsset(key, new URL(req.url).searchParams.get("sig"))) {
        throw new ArchiveFetchError("Asset address was not issued by this service", 403);
      }
      const asset = await cache.getOrCreate(key, async () => {
        const resource = await fetcher(key, { maxBytes: MAX_ASSET_BYTES, timeoutMs: 5000, accept: "image/*,font/*,application/octet-stream;q=0.8" });
        if (resource.status !== 200) throw new ArchiveFetchError("Asset upstream returned an error", 502);
        const contentType = validateAsset(resource);
        const completedAt = now();
        return { body: resource.body, contentType, cacheable: canCacheAsset(resource.headers, completedAt), expiresAt: completedAt + ASSET_CACHE_TTL };
      }, undefined, req.signal);
      const maxAge = Math.max(0, Math.min(ASSET_CACHE_TTL / 1000, Math.floor((asset.expiresAt - now()) / 1000)));
      return new Response(new Uint8Array(asset.body.buffer as ArrayBuffer, asset.body.byteOffset, asset.body.byteLength), {
        headers: {
          ...cors,
          Vary: "Origin",
          "Content-Type": asset.contentType,
          "Content-Length": String(asset.body.length),
          "Cache-Control": asset.cacheable ? `public, max-age=${maxAge}` : "no-store",
          "X-Content-Type-Options": "nosniff",
          // SVG remains useful in <img>, but cannot run scripts when navigated
          // to directly. These headers apply to every asset, including polyglots.
          "Content-Security-Policy": "sandbox; default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
          "Content-Disposition": "attachment",
        },
      });
    } catch (error) { return errorResponse(error, cors); }
  };
}

export const assetProxyRoute = createAssetProxyHandler();
