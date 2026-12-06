# API (`api/`)

Unified Bun API (`127.0.0.1:3000`) serving `/api/archive`, `/api/asset-proxy`, `/api/arena/lookup`, `/api/youtube/transcript`, `/api/annotations/margin`, and `/api/health`. No credentials or `.env` required; optional overrides are `API_PORT`, `ARCHIVE_CACHE_PATH` (default `./archive-snapshots.db`), and `API_PUBLIC_ORIGIN` (defaults to `http://localhost:$API_PORT`).

## Invariants

- **Archive capture (`/api/archive`):** Bounded HTTP + Lightning CSS (no headless browser, no source JS execution). `strippedScripts` flags executable `<script>` (excluding JSON-LD/JSON/importmap/speculationrules) or interactive embeds (`canvas`, `iframe`, `object`, `embed`, `video`, `audio`).
- **Snapshot cache & key bumps:** Fresh 15m, stale-while-revalidate up to 24h hard expiry (failed refreshes back off 1m without extending expiry). Memory: 50 entries / 32 MiB; SQLite WAL: 200 entries / 128 MiB. **Any capture, sanitization, or rewriting change must bump the `archive-v10` key in `api/archive/snapshot-cache.ts`.**
- **Archive caching & budgets:** Body is reader-invariant (assets rewritten to `API_PUBLIC_ORIGIN`, `X-Robots-Tag: noindex`, canonical `Link`); CORS varies by `Origin` so CDN caching stays disabled (`Cloudflare-CDN-Cache-Control: no-store`). Queryless URLs allow `Cache-Control: private, max-age=120, stale-while-revalidate=300`; query URLs stay `no-store`. Capture concurrency is 2 (max 8 queued), 4 concurrent resource downloads per capture, 4 MiB page / 2 MiB CSS decoded budgets.
- **Asset proxy (`/api/asset-proxy`):** Serves only HMAC-signed URLs (`url` + `sig`), content-validated with `nosniff` and sandbox CSP. SVGs use streaming XML parsing (1 MiB / 64 depth / 10k elements / 128 attrs). Key is auto-generated at `asset-signing.key` (mode `0600`) beside the snapshot DB; startup fails hard if unreadable/uncreatable so deploys roll back. Deleting it rotates the key (breaks cached page images for at most 24h).
- **Are.na (`/api/arena/lookup`):** Public `/v2/search` filtered by exact source URL (ignoring fragments) + public channel connections. Shared SQLite cache `arena-lookups.db` beside the snapshot DB (500 entries / 16 MiB, fresh 1h, stale-while-revalidate up to 24h); failed/partial lookups are never cached. 12s deadline, max 3 concurrent channel reads, 2 MiB JSON cap, no redirects or credentials.
- **YouTube (`/api/youtube/transcript`):** One watch-page fetch for title + captions, 15s deadline, 5 MiB watch / 2 MiB captions cap, fixed caption hosts, no redirects, bounded memory cache keyed by canonical video ID.
- **Margin (`/api/annotations/margin`):** Fixed anonymous upstream, no redirects/credentials/caching, 2 MiB cap, 8s deadline, in-flight dedup (max 8 concurrent, 30 burst / 5/s rate limit). See [annotations/README.md](annotations/README.md).

## Regression Checks

- `bun test --isolate api/annotations api/archive api/arena api/api.test.ts` (set `ARCHIVE_BROWSER_TESTS=1` for browser rendering/CSP tests).
- Before capture/CSS changes: `bun scripts/archive-baseline.ts /tmp/henry-archive-baseline`; after: `bun scripts/archive-compare.ts /tmp/henry-archive-baseline` (compares 1440px and 390px layout/screenshots across reference sites).
