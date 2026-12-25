# API (`api/`)

No credentials or `.env` required; optional overrides are `API_PORT`, `ARCHIVE_CACHE_PATH`, and `API_PUBLIC_ORIGIN`.

## Invariants

- **Archive capture (`/api/archive`):** bounded HTTP + Lightning CSS only—never launch a headless browser or execute source JS. Cache keys auto-fingerprint capture/sanitization sources (`ARCHIVE_CACHE_VERSION` in `api/archive/snapshot-cache.ts`).
- **Archive caching:** CORS varies by `Origin`, so keep CDN caching disabled (`Cloudflare-CDN-Cache-Control: no-store`) and query URLs `no-store`.
- **First look (`/api/page`):** the same kept copy as one HTML page, drawn before the app loads or without it. The Worker serves it at `henry.ink/page` only with its `script-src 'none'` + `sandbox` policy. This page has no browser cleaning pass, so `api/archive/article-page.test.ts` attacks it with that policy removed; add new bypasses there. Deploy the API before the website.
- **Asset proxy (`/api/asset-proxy`):** HMAC-signed URLs only (`nosniff` + sandbox CSP, streaming XML SVG parser). `asset-signing.key` (`0600`) must fail startup hard if unreadable/uncreatable so deploys roll back; deleting it rotates the key (expires cached page images within 24h).
- **Are.na & Margin:** no redirects, no credentials, never cache failed or partial lookups. See [annotations/README.md](annotations/README.md).

## Visual Regression

- Before capture/CSS changes: `bun scripts/archive-baseline.ts /tmp/henry-archive-baseline`; after: `bun scripts/archive-compare.ts /tmp/henry-archive-baseline`.
