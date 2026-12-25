import { CapturePool } from "@/api/archive/capture-pool";
import { cacheArchives, isArchiveResult } from "@/api/archive/processor";

export const capturePool = new CapturePool();

export const createArchive = cacheArchives(url => capturePool.run(url), {
  concurrency: 4,
  maxPending: 16,
  staleWhileRevalidateMs: (24 * 60 - 15) * 60 * 1000,
  refreshCooldownMs: 60_000,
  persistence: {
    path: process.env.ARCHIVE_CACHE_PATH || "archive-snapshots.db",
    maxEntries: 200, maxBytes: 128 * 1024 * 1024, validate: isArchiveResult,
  },
});
