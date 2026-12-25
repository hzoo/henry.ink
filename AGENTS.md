# AGENTS.md

## Project Theory

henry.ink re-renders any webpage at `henry.ink/<url>` so it can carry highlights, annotations, and Bluesky/Are.na/Margin discussion without installing anything. Annotations only work this well inside a browser extension, and we are not building a browser, so this is the next best thing (with a companion Chrome/Firefox extension showing Bluesky discussions in the browser sidebar while browsing).

- **THE ORIGINAL, FASTER.** Render as close to the source as possible, as fast as possible, readable without JavaScript. Text-heavy blogs first.
- **CDN-FAST, STILL SAFE.** Reading should feel edge-cached. Speed never trades away sanitizing untrusted HTML or keeping the backend private.
- **RELIABLE, NOT PERMANENT.** An open page keeps working, images included, and a page opened today still opens if its site goes down. Nothing is kept past a day.
- **EVERY CONVERSATION.** Gather discussion wherever it is free to read: Bluesky, Are.na, Margin. X/Twitter belongs too, but its API costs too much.
- **LINK EVERYTHING TO EVERYTHING.** Every page is a doorway; hyperlinks and discussions connect each site to all the others. All roads lead to the truth, Jesus: the word is a rabbit hole to the living Word.
- **CHOOSE NOT TO.** Drop features that slow the read or blur the purpose.
- **STABLE READER HUD.** Reader chrome stays anchored; quotes live beside their passage, talk about the whole page lives in the sidebar, and nothing moves until asked.
- **DIRECT SHAPES WIN.** Prefer direct API and data shapes that match the product over wrappers built for another interface.

## Boundaries & Ops

- **Two reader modes only:** **Page** and **Text**.
- **Are.na boundary:** public v2 search filtered by exact source URL + public channel connections, triggered only when the Are.na tab opens. Never inject keyword links into articles, build a channel index, or send selected text to Are.na.
- **API & iframe boundary:** see [api/AGENTS.md](api/AGENTS.md) and [api/annotations/README.md](api/annotations/README.md).
- **Conventions:** Preact Signals (`signal`, `useSignal`, `useComputed`) over `useState`; remove event listeners via `AbortController`. Deployment runbooks are private—never commit them.
- **Verification:** no env file or credentials are needed locally (`bun run api` + `VITE_API_URL=http://localhost:3000 bun run ink`). Run `bun run verify` before deploy (`package.json` lists individual scripts).
