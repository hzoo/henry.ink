# henry.ink

what if every webpage had marginalia for notes? what if you could see what people are saying about what you're reading, right now?

[![henry.ink example](https://github.com/user-attachments/assets/360f90d8-c365-43eb-b788-e54df07742ec)](https://henry.ink)

## how it works

*web version*: visit `henry.ink/domain.com` and see that page alongside what people are saying about it. reader mode for cleaner text, archive mode to see the original styling. the Are.na tab shows channels where the page has been saved.

*extension*: shows discussions about your current page in the browser sidebar.

## Origins & Evolution

This project began as a [browser extension](extension/) developed for the [Community Archive](https://www.community-archive.org/) hackathon, focusing on finding discussions about webpages across social platforms. It's been evolving from showing Twitter discussions to Bluesky, Are.na, etc.

### pondering

> what's on my mind; a north star to move towards. please check these out!
- [Chatting with Glue, 2020](https://a9.io/glue-comic/)
- [The Garden of Forking Memes, 2020](https://aaronzlewis.com/blog/2020/07/07/the-garden-of-forking-memes/)
- [Loom: interface to the multiverse, 2021](https://generative.ink/posts/loom-interface-to-the-multiverse/)
- [Bible references, footnotes, commentaries, concordance](https://en.wikipedia.org/wiki/Bible_citation)

## Verification

Browser development needs no env file or local API: `bun run ink` and
the extension use the deployed public services. OAuth settings come from the
checked-in client metadata.

To work on the API, run `bun run api`, then point the web app at it with
`VITE_API_URL=http://localhost:3000 bun run ink`. The API needs no credentials.
Its article snapshot cache is created locally. Are.na looks up the page URL
through public v2 search, then filters saved source URLs and reads their channel
connections. It needs no channel database, keyword index, or background sync.
See `.env.example` for optional port and storage overrides.

Run `bun install --frozen-lockfile`. For browser rendering and smoke tests (`bun run verify`, `bun run test:smoke`), install Chrome once with `bunx playwright install chrome`.

- `bun test`: fast unit/component tests; real-browser tests are skipped.
- `bun run verify`: web and API type checks, the full browser-enabled suite, production web build, and desktop/mobile smoke checks of that build.
- `bun run test:smoke`: recheck the existing `henry-ink/dist` build without rebuilding it.

The smoke checks use committed synthetic articles and intercepted API responses, not live upstream services. They verify typography/colors, content retention, script isolation, highlight ranges and jumps, archive reuse in text mode, and production API destinations. Screenshots are written to `test-results/`; they are review artifacts, not pixel-diff assertions. These checks do not prove that a live upstream is available, that every website keeps its original layout, or that the extension builds.

`deploy:ink` runs `verify` before publishing. `deploy:api` runs it too, then deploys that exact commit of `main` to the API server. Browser builds default to the deployed services; an optional `VITE_API_URL` override is checked to prevent HTTP or localhost API destinations in production.

## API server

The API runs on a Linux server from a read-only clone of this repo, as a sandboxed systemd user service ([`ops/henry-ink-api.service`](ops/henry-ink-api.service)) behind Caddy ([`ops/caddy-api.caddy`](ops/caddy-api.caddy)). It needs no env file or credentials.

- **Deploy:** `bun run deploy:api`. The server moves to `main`, restarts, and returns to the previous commit if `/api/health` fails.
- **First-time setup:** install bun, `git clone https://github.com/hzoo/henry.ink ~/apps/henry.ink`, `loginctl enable-linger`, run `~/apps/henry.ink/ops/deploy.sh`, and add `import /home/<user>/apps/henry.ink/ops/caddy-api.caddy` to `/etc/caddy/Caddyfile`.

## Deferred

- **Are.na v3 search:** Currently uses anonymous v2 search + public block connections ([Are.na API](https://www.are.na/developers/explore), [v3 search](https://www.are.na/developers/explore/search/search)). Move to v3 only when v2 retires or a server-side Premium credential is justified; never silently require Premium, fall back to private GraphQL, or restore keyword/local-index search.
- **Cloudflare KV cleaned-page cache (rejected Nov 2026, `claude/stored-pages-231d8b` `ae22fb3..31f7e7a`):** Live site already reads 0.9–1.6 s cold / 0.15–0.19 s repeat without it; KV added a first-read hop, shared Functions quota with Bluesky search, week-long bad captures, and 90-day third-party retention. Revisit only with preview measurements + rate-limiting.
- **Article as top-level document (`henry.ink/<url>`):** Moves untrusted markup onto the Bluesky session origin, requiring login on a separate origin; test cross-origin login in Chrome/Safari first.
- **Drop browser cleaning pass / load iframe from URL directly:** API runs the same allowlist under jsdom; remove the browser pass (prerequisite for direct iframe URLs) only with real-browser DOM parity evidence.
- **Cutting reader features for speed:** Out of scope. (`henry-ink/index.html` already prefetches `/api/archive` with `credentials: 'omit'` before JS loads, consumed by `archive-cache.ts`.)

## Future Ideas

- **Cross-Platform Integration**: Expand beyond Bluesky and Arena to include HN, Reddit, personal notes
- **Collaborative Reading**: Shared/Private annotation spaces and reading groups

## Related & Inspiration

**Project History:**
- [extension-find-annotations](https://github.com/hzoo/extension-find-annotations) - The original Community Archive extension that started this journey
- [Community Archive](https://www.community-archive.org/) - The hackathon that inspired the first version

**Similar Projects & Inspiration:**
- [emilyliu.me/blog/comments](https://emilyliu.me/blog/comments) - Thoughtful approach to web comments
- [bluniversal-comments](https://github.com/joneslloyd/bluniversal-comments) - Universal Bluesky comments
- [bluesky-comments](https://github.com/czue/bluesky-comments) - Another Bluesky comment integration
- [Hypothesis](https://web.hypothes.is/start) - The pioneering web annotation platform
- [Web Annotation History](https://en.wikipedia.org/wiki/Web_annotation) - Historical context
