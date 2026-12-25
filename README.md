# henry.ink

Marginalia for the web: visit `henry.ink/<url>` to read any page beside its Bluesky, Are.na, and Margin discussions without installing anything, or use the [browser extension](extension/README.md) while browsing.

[![henry.ink example](https://github.com/user-attachments/assets/360f90d8-c365-43eb-b788-e54df07742ec)](https://henry.ink)

- **Page** keeps the original layout and CSS (script-free, with a `No JS` cue when scripts/embeds were stripped).
- **Text** extracts clean readable prose from the same snapshot without re-fetching.

## Run & Verify

No `.env` or credentials needed for local development (`bun run ink` and the extension hit deployed services; run `bun run api` + `VITE_API_URL=http://localhost:3000 bun run ink` to test backend edits).

```bash
bun install --frozen-lockfile
bunx playwright install chrome   # once, for browser/smoke tests

bun run ink          # web dev server (http://127.0.0.1:3003)
bun run ext          # Chrome extension dev (cd extension && bun run dev:ff for Firefox)
bun run api          # local Bun API (http://127.0.0.1:3000)

bun run test         # fast isolated unit tests
bun run verify       # compile + lint + test:browser + build:ink + build:ext + test:smoke + docs check
bun run test:smoke   # re-run smoke checks against existing henry-ink/dist
```

`bun run deploy:ink` publishes the unified Cloudflare Worker (`henry.ink` + `bsky-search.henry.ink`, also deployed on push to `main`). `bun run deploy:api` verifies `main` and rolls out the sandboxed systemd API service ([`ops/henry-ink-api.service`](ops/henry-ink-api.service), [`ops/caddy-api.caddy`](ops/caddy-api.caddy)), rolling back if `/api/health` fails.

## Timeline

- **2025-03:** Browser extension showing Bluesky discussions beside the current webpage (`451125c`).
- **2025-07:** Launched `henry.ink/<url>` web reader and Are.na sidebar tab (`0e3b644` / `83afc4c`).
- **2025-08:** Consolidated archive capture, asset proxy, Are.na, and YouTube transcripts into one Bun API (`5de9015`).
- **2026-10:** Retired custom `ink.henry.annotate.*` curation in favor of an isolated iframe reader boundary and read-first Margin interop (`8c469c6`).
- **2026-11:** Switched Are.na to public URL discovery (`30c503f`), signed asset URLs + server-side allowlist cleaning (`4ed356e` / `ce43c36`), dropped Cloudflare KV page copies for ephemeral 24h VPS snapshots (`199093e`), and moved typechecking to `bun check` (`f0f25d2`).
- **2026-12:** Replaced headless Chrome capture with bounded HTTP + Lightning CSS (`1314ea0`), unified web + OAuth + Bluesky search into one Worker (`acd803b`), and shipped the warm-paper 2-mode (`Page · Text`) HUD with anchored `No JS` cue (`13b712b` / `e06097d`).

## Deferred

- **Are.na v3 search:** Move off anonymous v2 only if v2 retires or a server-side Premium credential is justified; never silently require Premium or restore keyword/local-index search.
- **Cloudflare KV cleaned-page cache (rejected Nov 2026):** Live site already reads 0.9–1.6s cold / 0.15–0.19s repeat; KV added a hop, shared Worker quota, week-long bad captures, and 90-day retention.
- **Article as top-level document:** Moves untrusted markup onto the Bluesky session origin; requires testing cross-origin login in Chrome/Safari first.
- **Drop browser cleaning pass / direct iframe URLs:** Requires real-browser DOM parity proof against the server jsdom cleaner.
- **Additional read adapters & spaces:** HN/Reddit/Semble/Seams/Glean read adapters or shared reading groups only when real use asks for them.

## North Stars

[Chatting with Glue](https://a9.io/glue-comic/) · [The Garden of Forking Memes](https://aaronzlewis.com/blog/2020/07/07/the-garden-of-forking-memes/) · [Loom](https://generative.ink/posts/loom-interface-to-the-multiverse/) · [Bible citation & marginalia](https://en.wikipedia.org/wiki/Bible_citation) · [Community Archive](https://www.community-archive.org/)
