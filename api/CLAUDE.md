# API Services

## Overview
Unified API server providing Archive, Arena, YouTube, and Margin annotation services. The server binds to `127.0.0.1` on port 3000 by default.

## Services

### Archive Service
Captures page HTML and CSS directly over bounded HTTP without a browser or executing source JavaScript, sanitizes the document, and processes CSS with Lightning CSS. Public destination validation, bounded downloads, and asset validation protect archive retrieval.

### Arena Service  
Finds public Are.na saves of a page URL and the channels containing them. The lookup is independent of article capture and needs no credentials or local channel database.

### YouTube Service
Retrieves video transcripts and titles server-side, with a bounded in-memory cache.

### Margin Annotation Service
Reads existing annotations through Margin's anonymous targets endpoint. This is read-only discovery, not a local indexer or record-writing service.

## Development Commands

```bash
# From project root
bun run api             # Start unified API server (port 3000)
```

## API Endpoints

### Archive Service

#### GET `/api/archive`
Creates a secure archive of a web page.

**Query Parameters:**
- `url` - Public HTTP(S) page URL (required)

**Response:**
```json
{
  "html": "archived HTML with security processing",
  "css": "processed and validated CSS",
  "textContent": "page text",
  "title": "Page Title",
  "strippedScripts": true,
  "htmlAttrs": { "lang": "en" },
  "bodyAttrs": { "class": "article" }
}
```

`css`, `title`, `strippedScripts`, `htmlAttrs`, and `bodyAttrs` are optional. `strippedScripts` reports whether executable `<script>` elements (excluding JSON-LD/JSON/importmap/speculationrules) or interactive embeds (`<canvas>`, `<iframe>`, `<object>`, `<embed>`, `<video>`, `<audio>`) were present in the captured document before sanitization. The body is the same for every reader: link destinations are the source's own and assets are named at `API_PUBLIC_ORIGIN`. Only the CORS headers are chosen per request, from the origin allowlist. It is sent with `X-Robots-Tag: noindex` and a canonical `Link` to the original.

Snapshots are fresh for 15 minutes and can be served stale while one background capture refreshes them, up to a hard 24-hour expiry. Failed refreshes back off for one minute without extending expiry. Memory is bounded to 50 entries / 32 MiB, SQLite (WAL mode) to 200 entries / 128 MiB of keys and JSON payloads. SQLite overhead is additional. Capture, sanitization, or rewriting changes must bump the `archive-v9` key in `snapshot-cache.ts`. Corrupt or unavailable persistence falls back to capture, and loaded values must pass the current result schema.

Cached reads have a separate, cheaper rate-limit budget from captures. Capture concurrency remains two, with at most eight pending distinct URLs. Shared/CDN caching stays disabled (`Cloudflare-CDN-Cache-Control: no-store`) because CORS varies by `Origin`; clean queryless URLs allow brief private browser caching (`Cache-Control: private, max-age=120, stale-while-revalidate=300`), while any URL with a query string stays `Cache-Control: no-store`.

Each capture permits four concurrent resource downloads. Decoded chunks consume a shared 4 MiB page budget and 2 MiB stylesheet budget before retention; exceeding either cancels active and queued downloads. Already-aborted readers cannot enqueue captures. Once admitted, captures finish within their deadline to populate the shared snapshot, even if a reader disconnects.

The web reader derives Text only from this same snapshot, with lazy Readability extraction and semantic HTML sanitization in the client. Switching modes does not fetch Jina or recapture the page. Original-layout CSS is unchanged by extraction.

#### GET `/api/asset-proxy`
Proxies validated image and font assets named by a cleaned page. This is not an unrestricted URL proxy: it serves only addresses this service signed.

**Query Parameters:**
- `url` - Exact referenced asset URL (required)
- `sig` - HMAC of that URL under the API's own signing key, written into the page when it was cleaned (required)

Assets are checked by content, bounded in size, and returned with `nosniff` and a sandbox CSP.

SVG validation uses streaming XML parsing with a 1 MiB / 64-level / 10,000-element / 128-attributes-per-element limit, not a DOM. Recognized font MIME mismatches are normalized to the detected font format; HTML and cross-family mismatches remain rejected. Signed addresses survive restarts and do not expire. The API makes its signing key on first start and keeps it as `asset-signing.key` beside the snapshot database (owner-only); there is nothing to configure. Deleting that file rotates the key, which breaks images in already-cleaned pages until each is next captured (at most a day). If the file cannot be read or created the API does not start, so a deploy rolls back.

### Arena Service

#### GET `/api/arena/lookup`

Parameters: `url` is a public HTTP(S) page URL; `page` is the result page, starting
at 1. The server searches the URL through `/v2/search`, keeps only blocks whose
source URL matches (ignoring fragments), then fetches their public channel
connections. Path case and query parameters remain significant. Text that only
mentions the URL is not evidence of a saved page.

Returns `blocks` with their record IDs, titles, types, excerpts, preview images,
creators, creation dates, and channel lookup states, plus `nextPage`. Channels
include their owner, visibility, description, and collection size when present.
Block creation is distinct from the date someone connected it to a channel;
the latter and its attribution are not available in this response. Preview
images are restricted to Are.na's image CDN hosts. A failed channel lookup
retains the matching block. Failed and
partial results are not cached. Successful pages share a bounded five-minute
memory cache; each lookup has a twelve-second deadline, a bounded search page,
and at most three concurrent channel reads. Upstream JSON bodies are bounded
to 2 MiB. All upstream requests go to the fixed Are.na API without credentials
or redirects. No source-page URL is fetched by this endpoint.

The browser groups duplicate channels and links out to the original saves.
It does not decorate the article or embed a channel browser. Lookup starts when
the Are.na tab is opened and remains available when article capture fails.

### YouTube Service

#### GET `/api/youtube/transcript`
Retrieves a transcript and optional video title.

Title and captions reuse one watch-page download. Retrieval has a 15-second deadline, bounded decoded bodies (5 MiB watch / 2 MiB captions), fixed caption hosts, and no redirects. Cache keys use canonical video IDs; response IDs retain the caller's input.

**Query Parameters:**
- `videoId` - YouTube video ID or supported YouTube URL (required)
- `lang` - Transcript language (default: `en`)

**Response:**
```json
{
  "videoId": "video-id",
  "title": "Video Title",
  "transcript": [
    { "text": "Caption text", "offset": 0, "duration": 2.5, "lang": "en" }
  ]
}
```

### Margin Annotation Service

#### GET `/api/annotations/margin`
Reads annotations for a target URL from a fixed Margin upstream. No credentials are forwarded; redirects are blocked, responses are limited to 2 MiB, and an eight-second deadline covers body consumption. Responses are not cached.

**Query Parameters:**
- `url` - HTTP(S) target URL (required; passed as a query value, not fetched directly)
- `offset` - Upstream pagination offset (default: `0`, maximum: `10000`)

The response contains `items`, `skipped`, `via`, `target`, and `page`. Pages advance upstream by 50; `page.completeness` is always `unknown`. Record identity and unsupported selectors are preserved. Bodies remain untrusted text, not renderable markup. See [annotation interoperability](annotations/README.md) for the presentation contract.

Identical in-flight lookups share upstream work. At most eight distinct lookups run at once, with a separate 30-request burst / 5-per-second client budget. One reader cancelling does not cancel other subscribers; the last subscriber leaving cancels upstream work.

### Health Checks

#### GET `/api/health`
Unified API health check.

Reports `status` and services `archive`, `arena`, `youtube`, and `annotations`. Global `OPTIONS` handling provides CORS preflight responses.

## Environment Variables

No credentials, secrets or env file are required, in development or on the
server. Are.na search and channel reads use public REST endpoints.

```bash
API_PORT=3000  # Optional, defaults to 3000
ARCHIVE_CACHE_PATH=./archive-snapshots.db  # Optional; its directory must exist and be writable, and also holds asset-signing.key
API_PUBLIC_ORIGIN=https://api.henry.ink  # Set in the systemd unit; defaults to http://localhost:$API_PORT
```

## Reader Regression Checks

Run `bun test api/annotations api/archive api/api.test.ts` for capture isolation, asset validation, persistence, and extraction tests; add `ARCHIVE_BROWSER_TESTS=1` for browser rendering and CSP checks.

Before a processing change, run `bun scripts/archive-baseline.ts /tmp/henry-archive-baseline` to capture the seven reference sites. Afterward run `bun scripts/archive-compare.ts /tmp/henry-archive-baseline` to compare the saved inputs at 1440 and 390 pixels. The comparison checks layout metrics and viewport screenshots, masking native video/audio controls because their spinners are nondeterministic. Assets are shared between before/after renders. These are regression checks against the previous reader, not a claim of parity with source-site JavaScript.

For other articles, supply a JSON array of `["safe-name", "https://article-url"]` pairs as the baseline script's third argument. Captures exit nonzero if any site fails. Comparisons wait for fonts and lazy images before measuring layout. Run `bun test api/arena` for URL lookup, source matching, pagination, failure recovery, and request bounds.
