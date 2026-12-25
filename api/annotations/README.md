# Annotation Interoperability & Reader Boundary

Henry.ink reads existing annotation records (currently Margin's `at.margin.note` via anonymous targets API) before inventing another public schema. Article appearance and annotation interoperability stay independent.

## Reader Boundary

- Source HTML and CSS render inside a same-origin HTML blob iframe with `sandbox="allow-same-origin"` (no script permission) plus a document CSP. Blob URLs are revoked on cleanup; using blobs rather than `srcdoc` preserves legacy rendering modes.
- Parent-owned reader code handles selection, highlights, anchors, and link navigation. Source styles never enter the parent `<head>`. Notes render in shadow roots as plain text (`henry-ink/reader/page-notes.ts`), one out-of-flow host per passage: words sit in the margin where it is empty and open beneath the paragraph where it is not. Nothing moves until a passage is opened, and closing returns to the same line. CSS Highlights mark resolved quotes without mutating their text.
- Responses to the whole page live in the sidebar: comments, then people who only shared it, then posts that quote a passage. The article carries only the quotes beside their passages and, after its last line (`henry-ink/reader/article-end.ts`), one count that opens the sidebar.
- Bluesky posts carry no selector, so their words are matched against the article's (`src/lib/annotations/passages.ts`): eight in a row, or a shorter phrase the author set apart. Titles, link-card text, and passages that occur twice are never placed.
- The API sanitizes pages with the same allowlist the browser uses; the browser still sanitizes with its own parser on read.
- **DOM-clobbering guard:** Anchors keep source `id`/`name` (even DOM property names like `id="title"` or `<a name="links">`) so in-page jumps work. Only property-clobbering `name`/`id` on images and non-link `name` attributes are stripped (embeds, forms, iframes, and objects are removed whole).
- Flattened CSS `@import`s stay within capture budgets; `data-src`/`data-srcset` recover lazy images through the signed asset proxy. Script-driven typesetting, widgets, and media playback are not reproduced.

## Margin Contract

- `AnnotationView` is a presentation model, not a published lexicon. Preserve record URI and collection; `via` names the discovery service, not the authoring app. Deduplicate by record URI only.
- Treat body values and bookmark descriptions as untrusted plain text (never render declared HTML/Markdown). Never fetch reference-only bodies. Keep unsupported selectors explicitly unanchored rather than attaching them to arbitrary passages.
- Margin merges paginated indexes and filters hidden notes, so `page.completeness` is always `unknown` (offsets advance by 50). Labeled notes stay hidden conservatively; exact quotes with unique context anchor inline, and unmatched quotes stay in the sidebar.
- Do not introduce a custom passage-note lexicon unless existing schemas fail a concrete anchor or permission requirement. (Candidates for future read adapters: Semble, Seams, Glean—add only with fixtures, bounded requests, and explicit provenance.)
