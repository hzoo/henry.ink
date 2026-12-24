import type { ArchiveResponse } from '@/api/archive/routes';
import { apiBase } from '@/src/lib/api-url';
import { archiveRequestDependencies, requestArchive } from '@/henry-ink/reader/archive-request';
import { extractReadableArticle, type ReadableArticle } from '@/henry-ink/reader/readable';

interface Entry {
  archive: ArchiveResponse;
  expiresAt: number;
  readable?: Promise<ReadableArticle>;
}

interface Pending {
  controller: AbortController;
  promise: Promise<Entry>;
  listeners: Map<symbol, () => void>;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

declare global {
  interface Window {
    __henryArchivePreload?: { url: string; promise: Promise<Response> };
  }
}

async function loadArchive(url: string, signal: AbortSignal, onRetry: () => void): Promise<ArchiveResponse> {
  let failed: Response | undefined;
  if (typeof window !== 'undefined' && window.__henryArchivePreload?.url === url) {
    const preload = window.__henryArchivePreload;
    window.__henryArchivePreload = undefined;
    try {
      const response = await preload.promise;
      signal.throwIfAborted();
      if (response.ok) {
        const data = await response.json() as Partial<ArchiveResponse> | null;
        if (data && typeof data === 'object' && typeof data.html === 'string' && typeof data.textContent === 'string') {
          return data as ArchiveResponse;
        }
      } else failed = response;
    } catch {
      signal.throwIfAborted();
    }
  }
  return requestArchive(`${apiBase}/api/archive?${new URLSearchParams({ url })}`, signal, onRetry, {
    ...archiveRequestDependencies,
    fetch: (input, init) => {
      const response = failed;
      failed = undefined;
      return response ? Promise.resolve(response) : archiveRequestDependencies.fetch(input, init);
    },
  });
}

export function createArchiveCache({
  limit = 30,
  ttl = 15 * 60 * 1000,
  now = Date.now,
  load = loadArchive,
  extract = extractReadableArticle,
} = {}) {
  const entries = new Map<string, Entry>();
  const pending = new Map<string, Pending>();

  async function get(url: string, signal: AbortSignal, onRetry: () => void, held: boolean): Promise<Entry> {
    signal.throwIfAborted();
    const cached = entries.get(url);
    if (cached && (held || cached.expiresAt > now())) {
      entries.delete(url);
      entries.set(url, cached);
      return cached;
    }
    entries.delete(url);
    for (const [key, entry] of entries) if (entry.expiresAt <= now()) entries.delete(key);
    let request = pending.get(url);
    if (!request || request.controller.signal.aborted) {
      const controller = new AbortController();
      const listeners = new Map<symbol, () => void>();
      const promise = load(url, controller.signal, () => {
        for (const notify of listeners.values()) notify();
      }).then(archive => {
        controller.signal.throwIfAborted();
        const entry = { archive, expiresAt: now() + ttl };
        if (limit > 0) {
          entries.set(url, entry);
          while (entries.size > limit) entries.delete(entries.keys().next().value!);
        }
        return entry;
      });
      request = { controller, listeners, promise };
      pending.set(url, request);
      const current = request;
      const remove = () => { if (pending.get(url) === current) pending.delete(url); };
      promise.then(remove, remove);
    }
    const current = request;
    const token = Symbol();
    current.listeners.set(token, () => { if (!signal.aborted) onRetry(); });
    try {
      return await abortable(current.promise, signal);
    } finally {
      current.listeners.delete(token);
      // Mode effects unsubscribe/re-subscribe together. Give the new mode one
      // turn to adopt the request, but cancel abandoned navigation and retries.
      setTimeout(() => {
        if (!current.listeners.size && pending.get(url) === current) {
          pending.delete(url);
          current.controller.abort();
        }
      }, 0);
    }
  }

  return {
    async read(url: string, mode: 'archive' | 'md', signal: AbortSignal, onRetry = () => {}, held = false): Promise<ArchiveResponse> {
      const entry = await get(url, signal, onRetry, held);
      signal.throwIfAborted();
      if (mode === 'archive') return entry.archive;
      if (!entry.readable) {
        entry.readable = extract(entry.archive, url).catch(error => {
          entry.readable = undefined;
          throw error;
        });
      }
      const readable = await abortable(entry.readable, signal);
      signal.throwIfAborted();
      return {
        ...readable,
        resolvedUrl: entry.archive.resolvedUrl,
        strippedScripts: entry.archive.strippedScripts,
      };
    },
  };
}

export const archiveCache = createArchiveCache();
