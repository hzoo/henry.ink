import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ArchiveFetchError } from "@/api/archive/public-fetch";
import { SnapshotPersistence, type SnapshotPersistenceOptions } from "@/api/archive/snapshot-persistence";

export interface Held<T> {
  value: T;
  /** How long refreshes have been turned away in its favor. */
  heldMs: number;
}

export interface CacheOptions<T> {
  maxEntries: number;
  maxBytes: number;
  ttlMs: number;
  concurrency: number;
  maxPending: number;
  size?: (value: T) => number;
  /** Successful values may be delivered without retaining them in either tier, or without replacing the held one. */
  shouldCache?: (value: T, held?: Held<T>) => boolean;
  /** Additional time after ttlMs during which stale results may be served. Defaults to 0. */
  staleWhileRevalidateMs?: number;
  /** Delay after a failed background refresh. Defaults to 30 seconds; never extends expiry. */
  refreshCooldownMs?: number;
  now?: () => number;
  /** Values must round-trip through JSON. Validate the current schema before reuse. */
  persistence?: SnapshotPersistenceOptions & { validate: (value: unknown) => value is T };
}

/** Declines new work by throwing; may return a callback for when that work has ended. */
export type Admit = () => void | (() => void);

interface Job<T> {
  promise: Promise<T>;
  readers: number;
  /** Wanted regardless of readers, such as a background refresh. */
  pinned: boolean;
  /** Present only while queued. */
  cancel?: () => void;
}

interface Entry<T> {
  value: T;
  bytes: number;
  freshUntil: number;
  expires: number;
  retryAt: number;
  heldSince?: number;
}

export class SnapshotCache<T> {
  private cache = new Map<string, Entry<T>>();
  private pending = new Map<string, Job<T>>();
  private waiting: Array<() => void> = [];
  private active = 0;
  private bytes = 0;
  private readonly now: () => number;
  private readonly staleMs: number;
  private readonly cooldownMs: number;
  private readonly persistence?: SnapshotPersistence;

  constructor(private options: CacheOptions<T>) {
    this.now = options.now ?? Date.now;
    this.staleMs = options.staleWhileRevalidateMs ?? 0;
    this.cooldownMs = options.refreshCooldownMs ?? 30_000;
    for (const value of [options.maxEntries, options.maxBytes, options.ttlMs, this.staleMs, this.cooldownMs]) {
      if (!Number.isFinite(value) || value < 0) throw new RangeError("Cache limits must be finite and nonnegative");
    }
    for (const value of [options.concurrency, options.maxPending]) {
      if (!Number.isInteger(value) || value < 1) throw new RangeError("Cache queue limits must be positive integers");
    }
    if (!Number.isInteger(options.maxEntries)) throw new RangeError("maxEntries must be an integer");
    if (options.persistence) this.persistence = new SnapshotPersistence(options.persistence);
  }

  private remove(key: string): void {
    const entry = this.cache.get(key);
    if (entry) this.bytes -= entry.bytes;
    this.cache.delete(key);
  }

  async getOrCreate(key: string, create: () => Promise<T>, admit?: Admit, signal?: AbortSignal): Promise<T> {
    const now = this.now();
    for (const [key, entry] of this.cache) if (entry.expires <= now) this.remove(key);
    const cached = this.cache.get(key) ?? this.load(key, now);
    if (cached) {
      if (this.cache.has(key)) {
        this.cache.delete(key);
        this.cache.set(key, cached);
      }
      if (cached.freshUntil <= now && cached.retryAt <= now && !this.pending.has(key)
        && this.pending.size < this.options.maxPending) {
        // Stale readers never wait for refresh, and rejected refreshes are always observed.
        try { this.start(key, create, cached, admit).pinned = true; }
        catch { /* Admission declined; the cached copy is still good. */ }
      }
      return cached.value;
    }
    const existing = this.pending.get(key);
    if (existing) return this.join(existing, signal);
    if (this.pending.size >= this.options.maxPending) throw new ArchiveFetchError("Archive queue is full", 429);
    return this.join(this.start(key, create, undefined, admit), signal);
  }

  private join(job: Job<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) {
      job.pinned = true;
      return job.promise;
    }
    job.readers++;
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(new ArchiveFetchError("Request cancelled", 499));
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
      job.promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    }).finally(() => {
      if (!--job.readers && !job.pinned) job.cancel?.();
    });
  }

  /** Skip any cached value and wait for a new one. A failed or uncacheable refresh keeps the old entry. */
  async refresh(key: string, create: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key);
    if (existing) return this.join(existing);
    if (this.pending.size >= this.options.maxPending) throw new ArchiveFetchError("Archive queue is full", 429);
    return this.join(this.start(key, create, this.cache.get(key) ?? this.load(key, this.now())));
  }

  /** Release the database handle. The cache can continue operating in memory. */
  close(): void {
    this.persistence?.close();
  }

  private load(key: string, now: number): Entry<T> | undefined {
    const stored = this.persistence?.get(key, now);
    if (!stored) return;
    try {
      if (this.options.persistence?.validate(stored.value)) {
        const bytes = this.options.size
          ? this.measure(stored.value)
          : (stored.payloadBytes ?? this.measureJson(stored.value).bytes);
        const entry = {
          value: stored.value,
          freshUntil: stored.freshUntil,
          expires: stored.expires,
          retryAt: stored.retryAt,
          bytes,
        };
        this.remember(key, entry);
        return entry;
      }
    } catch { /* Invalid or incompatible persisted data is a miss. */ }
    this.persistence?.delete(key);
  }

  private measure(value: T): number {
    const bytes = this.options.size ? this.options.size(value) : this.measureJson(value).bytes;
    if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError("Invalid snapshot size");
    return bytes;
  }

  private measureJson(value: T): { bytes: number; payload: string } {
    const payload = JSON.stringify(value);
    if (payload === undefined) throw new RangeError("Invalid snapshot size");
    return { bytes: Buffer.byteLength(payload), payload };
  }

  private remember(key: string, entry: Entry<T>): void {
    this.remove(key);
    if (this.options.maxEntries === 0 || entry.bytes > this.options.maxBytes) return;
    while (this.cache.size >= this.options.maxEntries || this.bytes + entry.bytes > this.options.maxBytes) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
    this.cache.set(key, entry);
    this.bytes += entry.bytes;
  }

  private deferRefresh(key: string, stale?: Entry<T>): void {
    if (!stale) return;
    stale.retryAt = Math.min(stale.expires, this.now() + this.cooldownMs);
    // Eviction and a disk reload can replace the entry during capture.
    const current = this.cache.get(key);
    if (current?.expires === stale.expires) current.retryAt = stale.retryAt;
    this.persistence?.deferRefresh(key, stale.expires, stale.retryAt);
  }

  private start(key: string, create: () => Promise<T>, stale?: Entry<T>, admit?: Admit): Job<T> {
    // Admission follows hits/coalescing, but precedes any shared queue reservation.
    let release: void | (() => void);
    try { release = admit?.(); }
    catch (error) {
      this.deferRefresh(key, stale);
      throw error;
    }
    const job: Job<T> = { promise: undefined!, readers: 0, pinned: false };
    this.pending.set(key, job);
    const settle = () => {
      if (this.pending.get(key) === job) this.pending.delete(key);
      release?.();
      release = undefined;
    };
    job.promise = this.run(create, job, settle).then(value => {
      const freshUntil = this.now() + this.options.ttlMs;
      const entry = { value, freshUntil, expires: freshUntil + this.staleMs, retryAt: 0 };
      let keep = true;
      try { keep = this.options.shouldCache?.(value, stale && { value: stale.value, heldMs: this.now() - (stale.heldSince ?? this.now()) }) !== false; } catch { keep = false; }
      if (!keep) {
        // An incomplete refresh must not replace the complete copy readers already have.
        if (stale) stale.heldSince ??= this.now();
        this.deferRefresh(key, stale);
        return value;
      }
      this.remove(key);
      let serialized: string | undefined;
      try {
        let bytes: number;
        if (this.options.size) {
          bytes = this.measure(value);
        } else {
          const measured = this.measureJson(value);
          bytes = measured.bytes;
          serialized = measured.payload;
        }
        this.remember(key, { ...entry, bytes });
      } catch { /* Cache bookkeeping must not discard a successful capture. */ }
      this.persistence?.set(key, entry, this.now(), serialized);
      return value;
    }, error => {
      this.deferRefresh(key, stale);
      throw error;
    }).finally(settle);
    job.promise.catch(() => {});
    return job;
  }

  private async run(create: () => Promise<T>, job: Job<T>, dequeue: () => void): Promise<T> {
    if (this.active >= this.options.concurrency) {
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          job.cancel = undefined;
          resolve();
        };
        this.waiting.push(wake);
        job.cancel = () => {
          this.waiting = this.waiting.filter(waiter => waiter !== wake);
          dequeue();
          reject(new ArchiveFetchError("Request cancelled", 499));
        };
      });
    } else this.active++;
    try { return await create(); }
    finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

export const CAPTURE_SEMANTIC_FILES = [
  "../../src/lib/archive-document-mode.ts",
  "../../src/lib/reader-html-policy.ts",
  "asset-signature.ts",
  "asset-validation.ts",
  "browser-capture.ts",
  "captured-css.ts",
  "css-parser.ts",
  "embedded-svg.ts",
  "html-dom.ts",
  "processor.ts",
  "public-fetch.ts",
  "script-filter.ts",
  "srcset.ts",
  "trusted-cdns.ts",
  "used-css.ts",
] as const;

export const ARCHIVE_CACHE_VERSION = (() => {
  const hash = createHash("sha256");
  for (const file of CAPTURE_SEMANTIC_FILES) {
    hash.update(file).update("\0").update(readFileSync(join(import.meta.dir, file)));
  }
  return `archive-v10-${hash.digest("hex").slice(0, 12)}`;
})();

export function archiveCacheKey(url: string, version = ARCHIVE_CACHE_VERSION): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return JSON.stringify([version, parsed.href]);
}
