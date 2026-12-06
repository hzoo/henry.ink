type ReaderParam = 'post';

const HOST_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const RESERVED_PREFIXES = new Set(['profile', 'tools', 'extension']);

/** Change reader controls without re-encoding a source page's query string. */
export function withReaderParams(url: string, changes: Partial<Record<ReaderParam, string | null>>): string {
  const hashAt = url.indexOf('#');
  const hash = hashAt < 0 ? '' : url.slice(hashAt);
  const base = hashAt < 0 ? url : url.slice(0, hashAt);
  const queryAt = base.indexOf('?');
  const path = queryAt < 0 ? base : base.slice(0, queryAt);
  const parts = queryAt < 0 ? [] : base.slice(queryAt + 1).split('&');
  const replaced = new Set(Object.keys(changes));
  const query = parts.filter(part => !replaced.has(new URLSearchParams(part).keys().next().value || ''));
  for (const [key, value] of Object.entries(changes)) {
    if (value !== null && value !== undefined) query.push(`${key}=${encodeURIComponent(value)}`);
  }
  return path + (query.length ? `?${query.join('&')}` : '') + hash;
}

/** The flat reader URL convention reserves the post parameter. */
export function sourceFromReaderPath(path: string): string {
  return path.startsWith('/') ? withReaderParams(path, { post: null }).slice(1) : '';
}

export interface ParsedReaderTarget {
  /** Normalized source URL without fragment, suitable for API/search/cache keys. */
  targetUrl: string;
  /** Canonical reader path (leading single slash, elides https://, preserves http://, no fragment). */
  canonicalPath: string;
  /** Preserved fragment (including leading #), or empty string. */
  hash: string;
}

export function readerPathForUrl(targetUrl: string): string {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol === 'https:') {
      const path = parsed.pathname === '/' && !targetUrl.endsWith('/') && !parsed.search ? '' : parsed.pathname;
      return `/${parsed.host}${path}${parsed.search}`;
    }
    if (parsed.protocol === 'http:') {
      const path = parsed.pathname === '/' && !targetUrl.endsWith('/') && !parsed.search ? '' : parsed.pathname;
      return `/http://${parsed.host}${path}${parsed.search}`;
    }
  } catch { /* Fall through. */ }
  return `/${targetUrl.replace(/^\/+/, '')}`;
}

const SCHEME_PREFIX = /^(https?)(?::|%3a)\/+(.+)$/i;

function parseValidatedTargetUrl(candidate: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    !HOST_PATTERN.test(parsed.hostname)
  ) {
    return null;
  }
  return parsed;
}

function formatCanonicalPath(parsed: URL, hadExplicitRootSlash: boolean, rawQuery = ''): string {
  const query = rawQuery ? `?${rawQuery}` : parsed.search;
  const path = parsed.pathname === '/' && !hadExplicitRootSlash && !query ? '' : parsed.pathname;
  return parsed.protocol === 'https:'
    ? `/${parsed.host}${path}${query}`
    : `/http://${parsed.host}${path}${query}`;
}

/**
 * Worker-side parser for pasted scheme paths (`/https://...`, `/https:/...`, `/https%3A/...`).
 * Preserves the full raw query string (including `?post=`) and rejects open-redirect shapes.
 */
export function parsePastedSchemePath(url: URL): { protocol: 'https:' | 'http:'; canonicalPath: string } | null {
  if (!url.pathname.startsWith('/')) return null;
  const match = SCHEME_PREFIX.exec(url.pathname.slice(1));
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const rawRest = match[2];
  const rawQuery = url.search.startsWith('?') ? url.search.slice(1) : '';
  const parsed = parseValidatedTargetUrl(`${scheme}://${rawRest}${rawQuery ? `?${rawQuery}` : ''}`);
  if (!parsed) return null;
  const canonicalPath = formatCanonicalPath(parsed, rawRest.endsWith('/'), rawQuery);
  if (!canonicalPath.startsWith('/') || canonicalPath.startsWith('//') || /[\\\r\n]/.test(canonicalPath)) return null;
  return { protocol: parsed.protocol as 'https:' | 'http:', canonicalPath };
}

/**
 * Single parser for both address-bar paths (`/https://...`, `/https:/...`,
 * `/https%3A/...`, `/domain.com/path?a=1#h`) and user form input.
 */
export function parseReaderTarget(rawInput: string): ParsedReaderTarget | null {
  let trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) trimmed = sourceFromReaderPath(trimmed).trim();
  if (!trimmed) return null;

  const hashAt = trimmed.indexOf('#');
  const hash = hashAt < 0 ? '' : trimmed.slice(hashAt);
  const base = hashAt < 0 ? trimmed : trimmed.slice(0, hashAt);
  if (!base) return null;

  // Repair collapsed or percent-encoded schemes (e.g. https:/, https%3A/, HTTPS://).
  const schemeMatch = SCHEME_PREFIX.exec(base);
  let candidate: string;
  if (schemeMatch) {
    candidate = `${schemeMatch[1].toLowerCase()}://${schemeMatch[2]}`;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(base)) {
    return null;
  } else {
    const hostEnd = base.search(/[/?#]/);
    const hostPart = hostEnd < 0 ? base : base.slice(0, hostEnd);
    if (RESERVED_PREFIXES.has(hostPart.toLowerCase()) || !HOST_PATTERN.test(hostPart)) {
      return null;
    }
    candidate = `https://${base}`;
  }

  const parsed = parseValidatedTargetUrl(candidate);
  if (!parsed) return null;

  parsed.hash = '';
  const targetUrl = parsed.href;
  const hadExplicitRootSlash = /\/$/.test(base.split('?')[0]);
  const canonicalPath = formatCanonicalPath(parsed, hadExplicitRootSlash);

  return { targetUrl, canonicalPath, hash };
}

export function discussionShareUrl(source: string, post: string): string {
  const parsed = parseReaderTarget(source);
  const readerPath = parsed ? `${parsed.canonicalPath}${parsed.hash}` : readerPathForUrl(source);
  return withReaderParams(`https://henry.ink${readerPath}`, { post });
}
