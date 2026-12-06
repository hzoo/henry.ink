# AGENTS.md

## Project Theory

henry.ink re-renders any webpage at `henry.ink/<url>` so it can carry highlights, annotations, and Bluesky/Are.na/Margin discussion without installing anything. Annotations only work this well inside a browser extension, and we are not building a browser, so this is the next best thing (with a companion Chrome/Firefox extension showing Bluesky discussions in the browser sidebar while browsing).

- **THE ORIGINAL, FASTER.** Render as close to the source as possible, as fast as possible, readable without JavaScript. Text-heavy blogs first.
- **CDN-FAST, STILL SAFE.** Reading should feel edge-cached. Speed never trades away sanitizing untrusted HTML or keeping the backend private.
- **RELIABLE, NOT PERMANENT.** An open page keeps working, images included, and a page opened today still opens if its site goes down. Nothing is kept past a day.
- **EVERY CONVERSATION.** Gather discussion wherever it is free to read: Bluesky, Are.na, Margin. X/Twitter belongs too, but its API costs too much.
- **LINK EVERYTHING TO EVERYTHING.** Every page is a doorway; hyperlinks and discussions connect each site to all the others. All roads lead to the truth, Jesus: the word is a rabbit hole to the living Word.
- **CHOOSE NOT TO.** Drop features that slow the read or blur the purpose.
- **STABLE READER HUD.** Reader chrome stays anchored; content and discussion move inside it.
- **DIRECT SHAPES WIN.** Prefer direct API and data shapes that match the product over wrappers built for another interface.

## Architecture & Invariants

- **Web (`henry-ink/`):** Preact + Signals, TanStack Query, Tailwind CSS v4 (`@theme` in CSS), Vite. `/` is landing, `/profile/:username` is profile, every other path reads that URL (`?post=rkey` jumps to a post). Two modes only: **Page** and **Text**.
- **Unified Worker (`src/lib/worker.ts`):** serves `henry.ink` static assets, OAuth client metadata/callbacks, pasted `https://` `308` canonicalization, and `bsky-search.henry.ink`. `account_id` is pinned in `wrangler.toml`. Only Bluesky search needs bot credentials (`.dev.vars`).
- **Shared (`src/`) & Extension (`extension/`):** WXT Chrome/Firefox extension sharing components/hooks from `src/`.
- **API (`api/`):** Bun server on VPS behind Caddy (`ops/`). See [api/AGENTS.md](api/AGENTS.md) for capture/cache/proxy invariants and [api/annotations/README.md](api/annotations/README.md) for the iframe security boundary.
- **Are.na boundary:** public v2 search filtered by exact source URL + public channel connections, triggered only when the Are.na tab opens. Never inject keyword links into articles, build a channel index, send selected text to Are.na, or silently switch to v3 Premium.
- **Code style:** `@/` absolute imports, no `import *`; Preact Signals (`signal`, `useSignal`, `useComputed`) over `useState`; remove event listeners via `AbortController`. Deployment runbooks are private—never commit them.

## Verification

No env file or credentials are needed for web, extension, or local API (`bun run api` + `VITE_API_URL=http://localhost:3000 bun run ink`).

- `bun run compile` — typechecks web, API, extension, and Worker.
- `bun run test` — isolated unit tests (`bun run test:browser` adds Chrome rendering tests).
- `bun run verify` — full pre-deploy gate (`compile`, `test:browser`, `build:ink`, `build:ext`, `test:smoke`, docs link check).
- `bun run deploy:ink` / `bun run deploy:api` — verify, then deploy Worker or VPS API.
