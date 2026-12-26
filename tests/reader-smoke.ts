import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { loadEnv } from 'vite';
import { blueskySearchUrl, resolveApiBase } from '../src/lib/api-config';
import type { AnnotationView } from '../src/lib/annotations/margin';
import { readerFixtures } from './fixtures/reader';
import { articlePage, articlePageHeaders } from '../api/archive/article-page';

// Exercise the actual production bundle. Only transport responses are replaced;
// routing, fetch effects, sanitization, matching, CSS and click handlers are real.
const dist = resolve('henry-ink/dist');
assert(await Bun.file(`${dist}/index.html`).exists(), 'Run bun run build:ink first');
const env = loadEnv('production', process.cwd());
const api = resolveApiBase(env.VITE_API_URL, true);
const worker = blueskySearchUrl;
// Typed against Cloudflare's runtime by tsconfig.worker.json, not this one.
const edgeWorker: { fetch(request: Request, env: object, ctx: object): Promise<Response> } = (await import(resolve('src/lib/worker.ts'))).default;
const websiteOnly = process.argv.includes('--website');
const siteHeaders: Record<string, string> = {};
for (const line of /^\/\*\n((?:[ \t]+.*\n)+)/m.exec(await Bun.file(`${dist}/_headers`).text())?.[1].split('\n') ?? []) {
  const header = /^\s+([\w-]+): (.*)$/.exec(line);
  if (header) siteHeaders[header[1]] = header[2];
}
assert(siteHeaders['Content-Security-Policy'], 'The built site must ship its Content-Security-Policy');
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(request) {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    const path = resolve(dist, `.${pathname}`);
    if (path === dist) return new Response(Bun.file(`${dist}/index.html`), { headers: siteHeaders });
    if (!path.startsWith(`${dist}/`)) return new Response('Not found', { status: 404 });
    const file = Bun.file(path);
    return new Response(await file.exists() ? file : Bun.file(`${dist}/index.html`), { headers: siteHeaders });
  },
});
const reportPolicyViolations = (page: Page, failures: string[]) => page.on('console', message => {
  if (message.type() === 'error' && message.text().includes('Content Security Policy')) failures.push(message.text());
});
const origin = server.url.origin;
await mkdir('test-results', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(async error => {
  await server.stop(true);
  throw error;
});

async function openNotes(page: Page) {
  const button = page.getByRole('button', { name: 'Open notes', exact: true });
  if (await button.isVisible()) await button.click();
}

async function firstLookFlows(width: number) {
  const label = `First look ${width}px`;
  const paragraphs = Array.from({ length: 60 }, (_, i) => `<p id="p${i}">Passage ${i}: a line long enough to be read, kept and found again.</p>`).join('');
  const target = 'https://reader-fixtures.example/first-look';
  const page = articlePage({
    url: target, resolvedUrl: target, title: 'First look', textContent: '', htmlAttrs: {}, bodyAttrs: {},
    html: `<!doctype html><html><head></head><body><a href="#p40" target="_self">Jump</a>${paragraphs}</body></html>`,
    css: 'body{margin:0;padding:20px;font:18px/1.6 serif}',
  });
  let pages = 0;
  let status = 200;
  let css = '';
  let hold = Promise.resolve();
  let arrival = Promise.resolve();
  const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch() {
    pages++;
    await arrival;
    if (status !== 200) return new Response('{}', { status });
    return new Response(page.replace('</style>', () => `${css}</style>`), { headers: articlePageHeaders(api) });
  } });
  const assets = { fetch: async (request: Request) => {
    const file = Bun.file(resolve(dist, `.${new URL(request.url).pathname}`));
    return await file.exists() ? new Response(file, { headers: siteHeaders })
      : new Response(await Bun.file(`${dist}/index.html`).text(), { headers: { ...siteHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
  } };
  const edge = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    if (new URL(request.url).pathname.endsWith('.js')) await hold;
    return edgeWorker.fetch(request, { ASSETS: assets, API_ORIGIN: upstream.url.origin }, {});
  } });
  const reader = `${edge.url.origin}/reader-fixtures.example/first-look`;
  const failures: string[] = [];
  let archives = 0;
  const open = async (options: { js?: boolean; text?: boolean } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled: options.js ?? true, serviceWorkers: 'block' });
    if (options.text) await context.addInitScript(() => localStorage.setItem('content-mode', 'md'));
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === edge.url.origin) return route.continue();
      if (url.pathname === '/api/archive') archives++;
      return route.fulfill({ status: url.pathname === '/api/archive' ? 200 : 503, headers: { 'Access-Control-Allow-Origin': '*' },
        json: { url: target, resolvedUrl: target, title: 'Fallback', html: '<p id="fallback">Fallback article, fetched as data.</p>', css: '', textContent: 'Fallback' } });
    });
    const tab = await context.newPage();
    tab.setDefaultTimeout(8000);
    reportPolicyViolations(tab, failures);
    tab.on('pageerror', error => failures.push(error.message));
    return { tab, close: () => context.close() };
  };
  const first = '#first-look iframe';
  try {
    const quiet = await open({ js: false });
    await quiet.tab.goto(reader);
    await quiet.tab.frameLocator(first).locator('#p0').waitFor();
    await quiet.tab.getByRole('link', { name: 'Open original' }).waitFor();
    await quiet.close();

    let release = () => {};
    hold = new Promise(done => { release = done; });
    let arrive = () => {};
    arrival = new Promise(done => { arrive = done; });
    const live = await open();
    await live.tab.goto(reader, { waitUntil: 'commit' });
    await live.tab.waitForFunction(() => getComputedStyle(document.querySelector('.opening-name')!).opacity === '1');
    assert.equal(await live.tab.locator('.opening-name').textContent(), 'First look', 'A page that takes a moment must be named, not announced as loading');
    const early = await live.tab.locator('#first-bar .home').boundingBox();
    arrive();
    await live.tab.locator('.opening').waitFor({ state: 'hidden' });
    await live.tab.frameLocator(first).locator('#p20').waitFor();
    assert.equal(await live.tab.locator('header').count(), 0, 'The article must be readable before the app arrives');
    const at = await live.tab.locator(first).evaluate(el => {
      const view = (el as HTMLIFrameElement).contentWindow!;
      view.scrollTo(0, 700);
      return { y: view.scrollY, top: view.document.getElementById('p20')!.getBoundingClientRect().top, width: view.innerWidth };
    });
    release();
    await live.tab.locator('#first-look').waitFor({ state: 'detached' });
    assert(await live.tab.locator('#first-bar').isHidden(), 'The early bar must give way to the real one');
    const home = await live.tab.locator('header a').first().boundingBox();
    assert(early && home && Math.abs(early.x - home.x) < 1 && Math.abs(early.y - home.y) < 1, 'The bar must not move when the app takes it over');
    assert.deepEqual(await live.tab.locator('iframe[title="First look"]').evaluate(el => {
      const view = (el as HTMLIFrameElement).contentWindow!;
      return { y: view.scrollY, top: view.document.getElementById('p20')!.getBoundingClientRect().top, width: view.innerWidth };
    }), at, 'The app must take over without moving the line being read');
    assert.equal(archives, 0, 'The article must not be downloaded twice');
    await live.tab.getByRole('button', { name: 'Text', exact: true }).click();
    await live.tab.locator('.reader-prose').getByText('Passage 20:').waitFor();
    assert.equal(archives, 0, 'Text mode must reuse the article already here');
    await live.close();

    const text = await open({ text: true });
    await text.tab.goto(reader);
    assert.equal(await text.tab.locator(first).isVisible(), false, 'Text mode must not flash the page first');
    await text.tab.locator('.reader-prose').getByText('Passage 1:').waitFor();
    assert.equal(archives, 0);
    await text.close();

    css = 'html{scroll-snap-type:y mandatory}#p1{animation:a .3s infinite alternate}@keyframes a{to{margin-top:900px}}#p2{scroll-snap-align:start;height:200vh}';
    const restless = await open();
    await restless.tab.goto(reader);
    await restless.tab.locator('main iframe').waitFor();
    await restless.tab.locator('#first-look').waitFor({ state: 'detached', timeout: 6000 }).catch(() => assert.fail('A page that keeps scrolling itself must not hold the reader off'));
    await restless.close();
    css = '';

    status = 404;
    const missing = await open();
    await missing.tab.goto(reader);
    await missing.tab.getByRole('alert').waitFor();
    assert.equal(await missing.tab.locator('#first-look').count(), 0);
    assert.equal(archives, 0, 'A refusal already given must not be asked for again');
    await missing.close();

    status = 200;
    const broken = await open();
    await broken.tab.route('**/page?*', route => route.abort());
    await broken.tab.goto(reader);
    await broken.tab.frameLocator('iframe[title="Fallback"]').locator('#fallback').waitFor();
    assert.equal(archives, 1, 'Without a first look the reader must fetch the article itself');
    await broken.tab.locator('#first-look').waitFor({ state: 'detached' });
    await broken.close();
    assert.deepEqual(failures, []);
    assert(pages >= 4);
    console.info(`PASS ${label}: no JavaScript, handover in place, one download, Text mode, refusals, fallback`);
  } catch (error) {
    throw new Error(`${label}: ${String(error)}\n${failures.join('\n')}`, { cause: error });
  } finally { await edge.stop(true); await upstream.stop(true); }
}

async function websiteFlows(width: number) {
  const fixture = readerFixtures[0];
  const source = `${fixture.url}?token=a%2fb&tag=one+two&code=article-code&state=article-state`;
  const caseSource = source.replace('/custom-styled', '/Custom-Styled');
  const unavailableSource = 'https://reader-fixtures.example/unavailable?case=One%2fTwo';
  const linkedText = `@old.test ${caseSource}\n${source}`;
  const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const cid = `bafyrei${'a'.repeat(52)}`;
  const quote = fixture.paragraphs.at(-1)!;
  const longHandle = `${'a'.repeat(63)}.example`;
  const posts = Array.from({ length: 25 }, (_, index) => ({
    uri: `at://did:plc:fixture/app.bsky.feed.post/${index ? `plain${index}` : 'shared'}`,
    cid: `fixture${index}`, author: { did: 'did:plc:fixture', handle: index < 2 ? longHandle : 'reader.test', ...(index === 5 && { displayName: 'Hacker News Bot' }) },
    indexedAt: '2026-01-01T00:00:00Z', likeCount: 0, replyCount: index === 0 ? 1 : 0, repostCount: 0,
    record: { $type: 'app.bsky.feed.post', createdAt: '2026-01-01T00:00:00Z',
      text: index === 1 ? linkedText : index === 4 ? '> This passage is absent from this edition.\n\nDiscuss the earlier wording.'
        : index === 5 ? `> ${fixture.paragraphs[0]}\n\nAutomated repost.`
        : index ? `An observation about the article, number ${index}.` : `> An earlier passage is missing.\n\n> ${quote}\n\nLeave room for another reader.`,
      _annotation: index === 4 ? { quote: { unexpected: 'custom data' } } : undefined,
      facets: index === 1 ? [
        { index: { byteStart: 0, byteEnd: 9 }, features: [{ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:renamed' }] },
        { index: { byteStart: 10, byteEnd: 10 + caseSource.length }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: caseSource }] },
      ] : undefined },
    embed: index === 1 ? { $type: 'app.bsky.embed.recordWithMedia#view',
      media: { $type: 'app.bsky.embed.images#view', images: [{ thumb: image, fullsize: 'https://reader-images.example/full.png', alt: 'Shared shelf detail' }] },
      record: { $type: 'app.bsky.embed.record#view', record: { $type: 'app.bsky.embed.record#viewRecord',
        uri: 'at://did:plc:fixture/app.bsky.feed.post/quoted', cid, author: { did: 'did:plc:fixture', handle: 'reader.test' },
        indexedAt: '2026-01-01T00:00:00Z', value: { $type: 'app.bsky.feed.post', text: 'A quoted observation beside its image.', createdAt: '2026-01-01T00:00:00Z' } } },
    } : index === 2 ? { $type: 'app.bsky.embed.external#view', external: { uri: caseSource, title: 'Distinct case article', description: '' } }
      : index === 3 ? { $type: 'app.bsky.embed.video#view', cid, playlist: 'https://video.example/playlist.m3u8' } : undefined,
  }));
  const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addInitScript(() => {
    localStorage.setItem('site-annotations-domainSettings', JSON.stringify({ 'reader-fixtures.example': 'a' }));
    if (localStorage.getItem('site-annotations-autoFetchEnabled') === null) localStorage.setItem('site-annotations-autoFetchEnabled', 'false');
    const selectionPreference = 'site-annotations-showQuotePopupOnSelection';
    localStorage.setItem(selectionPreference, '{');
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === selectionPreference) throw new DOMException('Storage is full', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'atcute-oauth:did') throw new DOMException('Storage is blocked', 'SecurityError');
      return getItem.call(this, key);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const failures: string[] = [];
  const archiveRequests: string[] = [];
  const lookupPages: number[] = [];
  let threadRequests = 0;
  let postRequests = 0;
  let postsUnavailable = true;
  let threadUnavailable = true;
  let lookupUnavailable = true;
  let nextPageUnavailable = true;
  let releaseThread!: () => void;
  const threadReady = new Promise<void>(resolve => { releaseThread = resolve; });
  let releasePosts!: () => void;
  const postsReady = new Promise<void>(resolve => { releasePosts = resolve; });
  let releaseArchive = () => {};
  let archiveReady = Promise.resolve();
  page.on('pageerror', error => failures.push(error.message));
  reportPolicyViolations(page, failures);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    const json = (value: unknown) => route.fulfill({ json: value, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204,
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' } });
    if (url.origin === api) {
      if (url.pathname === '/api/archive') {
        archiveRequests.push(url.searchParams.get('url')!);
        if (url.searchParams.get('url') === unavailableSource) return route.fulfill({ status: 503, json: { error: 'Unavailable fixture' }, headers: { 'Access-Control-Allow-Origin': '*' } });
        await archiveReady;
        return json({ ...fixture.archive, url: source, resolvedUrl: source,
          css: `${fixture.archive.css}\n#last-paragraph{margin-top:1200px}` });
      }
      if (url.pathname === '/api/annotations/margin') {
        assert([source, unavailableSource].includes(url.searchParams.get('url')!));
        return json({ items: [], skipped: 0 });
      }
      if (url.pathname === '/api/arena/lookup') {
        if (url.searchParams.get('url') === unavailableSource) return json({ blocks: [{ id: 201, title: 'Saved page', kind: 'Link', channels: { state: 'ready', items: [{ slug: 'independent', title: 'Saved independently', visibility: 'closed' }], hasMore: false } }], nextPage: null });
        assert.equal(url.searchParams.get('url'), source, 'Are.na must look up the source URL, including its query bytes');
        const lookupPage = Number(url.searchParams.get('page'));
        lookupPages.push(lookupPage);
        if (lookupUnavailable || (lookupPage === 2 && nextPageUnavailable)) return route.fulfill({ status: 503, json: {}, headers: { 'Access-Control-Allow-Origin': '*' } });
        const channel = { slug: 'shared-reading', title: 'Shared reading', visibility: 'public', blockCount: 214,
          description: 'Essays, experiments, and tools for thinking together.', owner: { name: 'Fixture', slug: 'fixture' } };
        return json({ blocks: lookupPage === 1 ? [
          { id: 101, title: 'The shape of shared reading', kind: 'Link', previewUrl: 'https://images.are.na/fixture-preview.svg',
            creator: { name: 'Mira', slug: 'mira' }, createdAt: '2022-04-04T18:41:08.612Z',
            excerpt: 'A small library grows around a page: references, connections, and the people who notice them.', channels: { state: 'ready', items: [channel], hasMore: false } },
          { id: 102, title: 'Reading is a way of making connections', kind: 'Text', previewUrl: 'https://images.are.na/unavailable.png',
            creator: { name: 'Alex', slug: 'alex' }, createdAt: '2023-06-12T09:00:00Z',
            excerpt: 'The most useful marginalia points beyond the page. A collection becomes another way into an idea.', channels: { state: 'ready', items: [channel], hasMore: false } },
        ] : [{ id: 103, title: 'A note to return to', kind: 'Link', channels: { state: 'ready', items: [channel,
          { slug: 'further-reading', title: 'Further reading', visibility: 'closed', blockCount: 37, description: 'Sources to come back to.', owner: { name: 'Alex', slug: 'alex' } }], hasMore: false } }], nextPage: lookupPage === 1 ? 2 : null });
      }
    }
    if (url.href === 'https://images.are.na/fixture-preview.svg') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160"><rect width="120" height="160" fill="#eee9df"/><path d="M18 30h84M18 38h84M18 46h60M18 64h84M18 72h78M18 80h84M18 88h64" stroke="#555f48" stroke-width="3"/><circle cx="60" cy="124" r="16" fill="#a4b092"/></svg>' });
    if (url.href === 'https://images.are.na/unavailable.png') return route.fulfill({ status: 404, body: '' });
    if (url.origin === new URL(worker).origin && url.pathname === new URL(worker).pathname) {
      postRequests++;
      await postsReady;
      if (postsUnavailable) return route.fulfill({ status: 503, body: 'Search unavailable', headers: { 'Access-Control-Allow-Origin': '*' } });
      return json({ posts });
    }
    if (url.pathname === '/xrpc/app.bsky.feed.getPostThread') {
      threadRequests++;
      await threadReady;
      if (threadUnavailable) return route.fulfill({ status: 503, json: { error: 'ThreadUnavailable' }, headers: { 'Access-Control-Allow-Origin': '*' } });
      return json({ thread: { $type: 'app.bsky.feed.defs#threadViewPost', post: posts[0], replies: [
        { $type: 'app.bsky.feed.defs#threadViewPost', post: { ...posts[1], uri: 'at://did:plc:fixture/app.bsky.feed.post/reply', cid: 'reply',
          record: { $type: 'app.bsky.feed.post', text: 'A reply to the shared passage.', createdAt: '2026-01-01T00:00:00Z' } } },
      ] } });
    }
    failures.push(`Unexpected request: ${url.href}`);
    return route.abort();
  });
  try {
    await page.goto(`${origin}/not-a-web-address`);
    await page.getByLabel('Web address', { exact: true }).waitFor();
    await page.getByLabel('Web address', { exact: true }).fill('javascript:alert(1)');
    await page.getByRole('button', { name: 'Open page', exact: true }).click();
    assert.equal(await page.getByLabel('Web address', { exact: true }).evaluate(el => (el as HTMLInputElement).validity.valid), false);
    await page.getByLabel('Web address', { exact: true }).fill(source.replace('https://', ''));
    await page.getByRole('button', { name: 'Open page', exact: true }).click();
    await page.frameLocator('iframe[title]').locator('#last-paragraph').waitFor();
    await page.waitForFunction(() => {
      const signIn = document.querySelector<HTMLButtonElement>('[aria-label="Sign in with Bluesky"]');
      return signIn && !signIn.disabled;
    });
    assert.deepEqual(archiveRequests, [source], 'The URL form must preserve source queries');
    if (width < 1024) {
      await page.getByRole('button', { name: 'Open notes', exact: true }).click();
      const notes = page.getByRole('dialog', { name: 'Notes and discussions', exact: true });
      for (const isComposing of [true, false]) {
        const prevented = await notes.evaluate(async (element, composing) => {
          const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: composing });
          if (!composing) event.preventDefault();
          element.dispatchEvent(event);
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          return event.defaultPrevented;
        }, isComposing);
        assert.equal(prevented, !isComposing);
        assert(await notes.isVisible(), 'IME and already-handled Escape must keep Notes open');
      }
      await page.keyboard.press('Escape');
      await notes.waitFor({ state: 'hidden' });
    }
    await openNotes(page);
    await page.getByRole('tab', { name: 'Bluesky', exact: true }).click();
    assert.equal(postRequests, 0, 'Manual mode must not search before the user asks');
    await page.getByRole('button', { name: 'Search Bluesky', exact: true }).click();
    releasePosts();
    const searchError = page.getByRole('alert').filter({ hasText: 'Bluesky discussions couldn’t be loaded.' });
    await searchError.waitFor();
    postsUnavailable = false;
    assert.equal(await page.locator('iframe[title]').first().getAttribute('sandbox'), 'allow-same-origin', 'Only a browser that ignores the reader inside a locked frame may loosen it');
    const visibleLine = () => page.locator('iframe[title]').first().evaluate(el => Math.round((el as HTMLIFrameElement).contentDocument!.body.lastElementChild!.getBoundingClientRect().top));
    const scrollArticle = (top: number) => page.locator('iframe[title]').first().evaluate((el, at) => { (el as HTMLIFrameElement).contentWindow!.scrollTo({ top: at, behavior: 'instant' }); }, top);
    const articleScroll = () => page.locator('iframe[title]').first().evaluate(el => Math.round((el as HTMLIFrameElement).contentWindow!.scrollY));
    await page.locator('iframe[title]').first().evaluate(el => {
      const spacer = (el as HTMLIFrameElement).contentDocument!.createElement('div');
      spacer.style.height = '2000px';
      (el as HTMLIFrameElement).contentDocument!.body.append(spacer);
    });
    await scrollArticle(2600);
    const lineBefore = await visibleLine();
    await searchError.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.frameLocator('iframe[title]').locator('aside[aria-label]').waitFor({ state: 'attached' });
    const countLine = page.frameLocator('iframe[title]').getByRole('button', { name: /^\d+ responses on Bluesky$/, includeHidden: true });
    await countLine.waitFor({ state: 'attached' });
    await page.waitForTimeout(100);
    assert.equal(await visibleLine(), lineBefore, 'A line arriving above the reader must not move what they are reading');
    const quoting = page.locator('section[aria-label="Quoting a passage"] [data-post-rkey]');
    assert.deepEqual(await quoting.evaluateAll(posts => posts.map(post => (post as HTMLElement).dataset.postRkey)), ['shared'], 'Only placed posts belong under their passage heading');
    await scrollArticle(300);
    const readingAt = await articleScroll();
    const closeNotes = async () => { await page.locator('button[aria-label="Close notes"]:visible').last().click(); };
    await closeNotes();
    await page.getByRole('button', { name: /^\d+ responses to this page$/ }).click();
    await page.getByText('An observation about the article, number 6.').waitFor();
    assert.equal(await page.getByRole('tab', { name: 'Bluesky', exact: true }).getAttribute('aria-selected'), 'true');
    await closeNotes();
    assert.equal(await articleScroll(), readingAt, 'Opening and closing the responses must return to the exact line');
    await countLine.click();
    await page.getByText('An observation about the article, number 6.').waitFor();
    const discussion = page.locator('[data-post-rkey="shared"]');
    assert.equal(await discussion.locator('blockquote').innerText(), `An earlier passage is missing.\n\n${quote}`, 'A post must open with its passages');
    assert.equal(await page.locator('[data-post-rkey="plain5"]').count(), 0, 'Automated posts must stay out of the list');
    assert.equal(await page.frameLocator('iframe[title]').getByText('Automated repost.').count(), 0, 'Automated posts must stay out of the article');
    assert.equal(postRequests, 2, 'Manual search and explicit retry must each fetch once');
    postsUnavailable = true;
    await page.getByRole('button', { name: 'Refresh Bluesky discussions', exact: true }).click();
    await searchError.waitFor();
    assert(await discussion.isVisible(), 'A failed refresh must preserve loaded discussions');
    postsUnavailable = false;
    await searchError.getByRole('button', { name: 'Try again', exact: true }).click();
    await searchError.waitFor({ state: 'detached' });
    assert.equal(postRequests, 4, 'Refreshing a manual search and retrying it must each fetch once');
    const linkedPost = page.locator('[data-post-rkey="plain1"]');
    assert.equal(await linkedPost.getByRole('link', { name: '@old.test', exact: true }).getAttribute('href'), 'https://bsky.app/profile/did%3Aplc%3Arenamed');
    assert.equal(await linkedPost.getByRole('link', { name: caseSource, exact: true }).getAttribute('href'), caseSource);
    assert((await linkedPost.innerText()).includes(source), 'Plain post text must retain the source URL');
    assert.equal(await linkedPost.getByRole('link', { name: 'Shared shelf detail', exact: true }).getAttribute('href'), 'https://reader-images.example/full.png');
    await linkedPost.getByText('A quoted observation beside its image.', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-post-rkey="plain2"]').getByRole('link').filter({ hasText: 'Distinct case article' }).getAttribute('href'), caseSource);
    assert.equal(await page.locator('[data-post-rkey="plain3"]').getByRole('link', { name: 'Watch video on Bluesky', exact: true }).getAttribute('href'), 'https://bsky.app/profile/did:plc:fixture/post/plain3');
    assert.equal(threadRequests, 0, 'Search results must not eagerly fetch threads');
    for (const [name, label] of [['Reply', 'Reply on Bluesky, 1'], ['Repost', 'Repost on Bluesky'], ['Like', 'Like on Bluesky']]) {
      const action = discussion.getByRole('link', { name: label, exact: true });
      assert.equal(await action.getAttribute('href'), 'https://bsky.app/profile/did:plc:fixture/post/shared', `Signed-out ${name} must open the post`);
      const size = (await action.boundingBox())!;
      assert(size.width >= 40 && size.height >= 40);
    }
    await discussion.getByRole('button', { name: 'Load replies', exact: true }).click();
    await discussion.getByText('Loading replies…', { exact: true }).waitFor();
    releaseThread();
    const repliesError = discussion.getByRole('alert').filter({ hasText: 'Replies could not be loaded.' });
    await repliesError.waitFor();
    threadUnavailable = false;
    await repliesError.getByRole('button', { name: 'Try again', exact: true }).click();
    const reply = discussion.locator('[data-post-rkey="reply"]');
    await reply.getByText('A reply to the shared passage.', { exact: true }).waitFor();
    for (const post of [discussion, reply]) {
      assert(await post.evaluate(el => el.scrollWidth <= el.clientWidth), 'Long account handles must fit discussion posts and replies');
    }
    const collapseReply = reply.getByRole('button', { name: 'Collapse thread', exact: true });
    await collapseReply.focus();
    await page.keyboard.press('Enter');
    const expandReply = reply.getByRole('button', { name: 'Expand thread', exact: true });
    assert(await expandReply.evaluate(el => el === document.activeElement), 'Collapsing a nested thread must preserve keyboard focus');
    await page.keyboard.press('Space');
    assert(await collapseReply.evaluate(el => el === document.activeElement), 'Expanding a nested thread must preserve keyboard focus');
    await discussion.getByRole('button', { name: 'Hide replies', exact: true }).click();
    await discussion.getByRole('button', { name: 'Load replies', exact: true }).click();
    await discussion.getByText('A reply to the shared passage.', { exact: true }).waitFor();
    assert.equal(threadRequests, 2, 'Retry must fetch once; reopening and nested toggles must reuse the thread');
    await discussion.getByRole('button', { name: 'Show quote in article', exact: true }).click();
    await page.waitForFunction(() => !!(document.querySelector('iframe') as HTMLIFrameElement)?.contentDocument?.querySelector('aside')?.shadowRoot?.activeElement);
    const pageNote = page.frameLocator('iframe[title]').first();
    await pageNote.getByRole('button', { name: '1 reply', exact: true }).click();
    await pageNote.getByText('A reply to the shared passage.', { exact: true }).waitFor();
    const redrawn = await page.locator('iframe[title]').first().evaluate(async el => {
      const view = (el as HTMLIFrameElement).contentWindow!;
      const note = () => view.document.querySelector('aside[aria-label]')!.shadowRoot!;
      view.scrollBy(0, 60);
      const before = note();
      const scroll = view.scrollY;
      view.dispatchEvent(new Event('resize'));
      for (let turn = 0; turn < 40 && note() === before; turn++) await new Promise(resolve => setTimeout(resolve, 25));
      return { redrawn: note() !== before, words: note().textContent!.includes('A reply to the shared passage.'), moved: view.scrollY - scroll };
    });
    assert.deepEqual(redrawn, { redrawn: true, words: true, moved: 0 }, 'Redrawing the notes must keep opened replies in place');
    await openNotes(page);
    const commentButton = page.getByRole('button', { name: 'Add a comment', exact: true });
    await commentButton.click();
    const composer = page.getByRole('dialog', { name: 'Comment on this page', exact: true });
    await composer.waitFor();
    assert(await composer.locator('textarea').evaluate(el => el === document.activeElement), 'The composer must focus its editor');
    const editor = composer.locator('textarea');
    const postButton = composer.getByRole('button', { name: 'Post on Bluesky', exact: true });
    const postLink = composer.getByRole('link', { name: 'Post on Bluesky', exact: true });
    assert(await postButton.isDisabled(), 'An empty comment must not post');
    const composed = async () => new URL((await postLink.getAttribute('href'))!).searchParams.get('text')!;
    await editor.fill('x');
    const ending = (await composed()).slice(1);
    assert.equal(ending, `\n\n${source}`, 'A signed-out post must link the page');
    const { host, pathname, search } = new URL(source);
    const counted = `\n\n${host}${(pathname + search).slice(0, 13)}...`.length;
    const room = 300 - counted;
    await editor.fill('🙂'.repeat(room));
    await composer.getByText('0', { exact: true }).waitFor();
    assert(await postLink.isVisible(), 'A 300-grapheme emoji post must remain valid');
    await editor.fill('a'.repeat(room + 1));
    assert(await postButton.isDisabled(), 'Posts above 300 graphemes must be blocked');
    const byteRoom = 3000 - counted;
    const family = '👨‍👩‍👧‍👦'.repeat(Math.floor(byteRoom / 25)) + 'a'.repeat(byteRoom % 25);
    await editor.fill(family);
    assert.equal(await editor.inputValue(), family, 'The input cap must preserve valid ZWJ emoji');
    assert(await postLink.isVisible(), 'A post at the 3000-byte limit must remain valid');
    await editor.fill(`${family}👨‍👩‍👧‍👦`);
    await composer.getByText('25 bytes over limit', { exact: true }).waitFor();
    assert(await postButton.isDisabled(), 'Posts above 3000 bytes must be blocked');
    await page.keyboard.press('Escape');
    await composer.waitFor({ state: 'detached' });
    assert(await commentButton.evaluate(el => el === document.activeElement), 'Composer dismissal must restore its trigger focus');
    if (width < 1024) await page.getByRole('dialog', { name: 'Notes and discussions', exact: true }).waitFor();
    await commentButton.click();
    await composer.waitFor();
    assert.equal(await editor.inputValue(), `${family}👨‍👩‍👧‍👦`, 'Dismissing the composer must keep what was written');
    const draft = 'A draft that stays with this article.';
    await editor.fill(draft);
    const draftLink = postLink;
    const draftHref = await draftLink.getAttribute('href');
    await page.goBack();
    await page.waitForFunction(() => location.pathname === '/not-a-web-address' && !!document.querySelector('#page-url'));
    assert.equal(await editor.inputValue(), draft, 'History navigation must preserve the draft');
    assert.equal(await draftLink.getAttribute('href'), draftHref, 'History navigation must not retarget the draft source');
    await page.goForward();
    await page.frameLocator('iframe[title]').locator('#last-paragraph').waitFor();
    assert.equal(await editor.inputValue(), draft);
    assert.equal(await draftLink.getAttribute('href'), draftHref);
    await page.keyboard.press('Escape');
    await composer.waitFor({ state: 'detached' });
    // Subsequent navigations exercise normal automatic search with the same source.
    await page.evaluate(() => localStorage.setItem('site-annotations-autoFetchEnabled', 'true'));

    archiveReady = new Promise<void>(resolve => { releaseArchive = resolve; });
    await page.goto(`${origin}/${source}&post=shared`);
    await page.locator('[data-post-rkey="shared"]').waitFor({ state: 'attached' });
    releaseArchive();
    archiveReady = Promise.resolve();
    await page.waitForFunction(() => {
      const frame = document.querySelector('iframe') as HTMLIFrameElement;
      return !!frame?.contentDocument?.querySelector('aside')?.shadowRoot?.activeElement;
    });
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.waitForFunction(() => !!document.querySelector('main aside')?.shadowRoot?.activeElement);

    await page.goto(`${origin}/${source}&post=plain4`);
    await page.waitForFunction(() => (document.activeElement as HTMLElement)?.dataset.postRkey === 'plain4');
    assert.equal(await page.locator('[data-post-rkey="plain4"]').getByRole('button', { name: 'Show quote in article', exact: true }).count(), 0, 'Unplaced quotes must not offer a dead article jump');
    if (width < 1024) await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Page', exact: true }).click();
    await page.waitForFunction(() => (document.activeElement as HTMLElement)?.dataset.postRkey === 'plain4');

    await page.goto(`${origin}/${source}&post=plain5`);
    await page.locator('[data-post-rkey="plain5"]').waitFor({ state: 'attached' });
    await openNotes(page);
    await page.getByRole('tab', { name: 'Notes', exact: true }).click();
    await page.getByRole('tab', { name: 'Bluesky', exact: true }).click();
    await page.locator('[data-post-rkey="plain5"]').waitFor({ state: 'attached' });

    await page.goto(`${origin}/${source}&post=plain24`);
    await page.waitForFunction(() => (document.activeElement as HTMLElement)?.dataset.postRkey === 'plain24');
    await page.getByRole('tab', { name: 'Bluesky', exact: true, selected: true }).waitFor();
    if (width < 1024) await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.waitForFunction(() => (document.activeElement as HTMLElement)?.dataset.postRkey === 'plain24');
    if (width < 1024) await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Page', exact: true }).click();
    await page.frameLocator('iframe[title]').locator('#last-paragraph').waitFor();
    await page.waitForFunction(() => (document.activeElement as HTMLElement)?.dataset.postRkey === 'plain24');
    const beforeArena = archiveRequests.length;
    assert.equal(lookupPages.length, 0, 'Are.na must stay quiet until its tab is opened');
    await page.getByRole('tab', { name: 'Are.na', exact: true }).click();
    await page.getByText('Couldn’t load Are.na saves.', { exact: true }).waitFor();
    lookupUnavailable = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    const channel = page.getByRole('link', { name: 'Shared reading', exact: true });
    await channel.waitFor();
    assert.equal(await channel.count(), 1, 'Copies of the page in one channel must share a row');
    assert.equal(await channel.getAttribute('href'), 'https://www.are.na/channel/shared-reading');
    assert.equal(await page.getByRole('link', { name: 'Channel owner: Fixture', exact: true }).getAttribute('href'), 'https://www.are.na/fixture');
    for (const id of [101, 102]) assert.equal(await page.getByRole('link', { name: `Open saved block ${id} on Are.na`, exact: true }).getAttribute('href'), `https://www.are.na/block/${id}`);
    await page.getByText('Essays, experiments, and tools for thinking together.', { exact: true }).waitFor();
    await page.getByText('214 blocks', { exact: true }).waitFor();
    const versions = page.getByRole('region', { name: 'Saved versions', exact: true });
    await versions.getByText('The most useful marginalia points beyond the page. A collection becomes another way into an idea.', { exact: true }).waitFor();
    assert.equal(await versions.getByRole('link', { name: 'Block creator: Mira', exact: true }).getAttribute('href'), 'https://www.are.na/mira');
    assert.equal(await versions.locator('time').first().getAttribute('datetime'), '2022-04-04T18:41:08.612Z');
    const imageSave = versions.getByRole('link', { name: 'Open saved block 101 on Are.na', exact: true });
    await imageSave.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => { const img = document.querySelector('[aria-label="Open saved block 101 on Are.na"] img') as HTMLImageElement | null; return img?.complete && img.naturalWidth > 0; });
    const textSave = versions.getByRole('link', { name: 'Open saved block 102 on Are.na', exact: true });
    await textSave.scrollIntoViewIfNeeded();
    await textSave.locator('img').waitFor({ state: 'detached' });
    await textSave.getByText('Text', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Load more results', exact: true }).click();
    await page.getByText('More results couldn’t be loaded.', { exact: true }).waitFor();
    assert.equal(await channel.count(), 1, 'A later-page failure must preserve loaded saves');
    nextPageUnavailable = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByRole('link', { name: 'Further reading', exact: true }).waitFor();
    assert.equal(await channel.count(), 1, 'Later pages must merge duplicate channels');
    assert.deepEqual(lookupPages, [1, 1, 2, 2]);
    assert.equal(await page.frameLocator('iframe[title]').locator('.arena-channel-link').count(), 0, 'URL discovery must not decorate article text');
    if (width < 1024) await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.locator('main aside').waitFor({ state: 'attached' });
    assert.equal(await page.getByRole('tab', { name: 'Are.na', exact: true, includeHidden: true }).getAttribute('aria-selected'), 'true', 'Reading mode changes must preserve the selected source');
    assert.equal(archiveRequests.length, beforeArena, 'Are.na browsing must reuse the article');
    await openNotes(page);
    await page.getByRole('tabpanel').filter({ visible: true }).locator('[aria-busy]').evaluate(el => { el.scrollTop = 0; });
    await page.screenshot({ path: `test-results/website-flows-${width}.png` });
    const beforeHome = archiveRequests.length;
    if (width < 1024) await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'henry.ink', exact: true }).click();
    await page.getByLabel('Web address', { exact: true }).waitFor();
    assert.equal(page.url(), `${origin}/`, 'Home must stay on the current site');
    await page.goBack();
    await page.locator('main p').filter({ hasText: quote }).first().waitFor();
    assert.equal(archiveRequests.length, beforeHome, 'Returning from Home must reuse the article');
    await page.goto(`${origin}/${unavailableSource}`);
    await page.locator('main button').filter({ hasText: 'Try again' }).waitFor({ state: 'attached' });
    await openNotes(page);
    await page.getByRole('tab', { name: 'Are.na', exact: true }).click();
    await page.getByRole('link', { name: 'Saved independently', exact: true }).waitFor();
    assert.equal(await page.locator('main iframe').count(), 0, 'URL lookup must work even without an article document');
    await page.screenshot({ path: `test-results/arena-without-article-${width}.png` });
    assert.deepEqual(failures, []);
    console.info(`PASS Website flows ${width}px: manual search, social links/media, composer focus, quote fallbacks, URL saves and source queries`);
  } catch (error) {
    console.error('Website flow failure', { width, url: page.url(), failures, archiveRequests, lookupPages }, error);
    await page.screenshot({ path: `test-results/website-flows-${width}-failed.png`, timeout: 5000 }).catch(() => {});
    throw error;
  } finally { releasePosts(); releaseArchive(); releaseThread(); await context.close(); }
}
async function readingFlows(width: number) {
  const first = 'https://reader-fixtures.example/long-read';
  const second = 'https://reader-fixtures.example/second-read';
  const line = (i: number) => `Passage number ${i} is a sentence that only appears once in this long article about reading.`;
  const article = (title: string) => `<h1>${title}</h1><nav><p>Site navigation that Text mode may drop.</p></nav><p><a href="#p50">Skip to passage fifty</a></p><img src="${api}/api/asset-proxy?url=late" alt="Late figure">`
    + Array.from({ length: 60 }, (_, i) => `<p id="p${i}">${line(i)}</p>`).join('')
    + `<p><a href="${title === 'First' ? '/second-read' : '/long-read'}">Continue reading</a></p>`;
  const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addInitScript(() => localStorage.setItem('site-annotations-autoFetchEnabled', 'false'));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const failures: string[] = [];
  let offline = false;
  let imageDelay = 0;
  page.on('pageerror', error => failures.push(error.message));
  reportPolicyViolations(page, failures);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    if (offline) return route.abort('internetdisconnected');
    if (url.origin === 'https://www.youtube-nocookie.com') return route.fulfill({ contentType: 'text/html', body: '<p>Video</p>' });
    if (url.origin === new URL(worker).origin) return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { posts: [] } });
    if (url.pathname === '/api/annotations/margin') return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { items: [], skipped: 0 } });
    if (url.origin === api && url.pathname === '/api/archive') {
      const target = url.searchParams.get('url')!;
      const title = target === second ? 'Second' : 'First';
      return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { html: article(title), title, textContent: line(0),
        css: 'body{margin:0;padding:16px;font:18px/1.6 serif}img{width:100%;height:auto}', strippedScripts: true, url: target, resolvedUrl: target } });
    }
    if (url.href === `${api}/api/asset-proxy?url=late`) {
      if (imageDelay) await new Promise(resolve => setTimeout(resolve, imageDelay));
      return route.fulfill({ contentType: 'image/svg+xml', headers: { 'Cache-Control': 'no-store' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="500"><rect width="600" height="500" fill="#ddd"/></svg>' });
    }
    failures.push(`Unexpected request: ${url.href}`);
    return route.abort();
  });
  // Distance of a passage from the top of whichever document is being read; null while it is not shown.
  const passageTop = (index: number) => page.evaluate(text => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title]');
    const doc = frame ? frame.contentDocument : document;
    const node = [...doc?.querySelectorAll(frame ? 'p' : '.reader-prose p') ?? []].find(p => p.textContent === text);
    if (!node) return null;
    return node.getBoundingClientRect().top - (frame ? 0 : document.querySelector('.reader-prose')!.closest('[data-reader-scroll]')!.getBoundingClientRect().top);
  }, line(index));
  const atPassage = (index: number, label: string) => until(async () => {
    const top = await passageTop(index);
    return top !== null && Math.abs(top) < 60;
  }, async () => `${label}: passage ${index} is at ${await passageTop(index)}`);
  const atStart = (label: string) => until(async () => {
    const top = await passageTop(0);
    return top !== null && top > 60;
  }, async () => `${label}: expected the start of the article, first passage is at ${await passageTop(0)}`);
  const scrollToPassage = async (index: number) => {
    await page.mouse.move(100, 400);
    await page.mouse.wheel(0, 1);
    await page.waitForTimeout(50);
    await page.evaluate(text => {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[title]');
      const doc = frame ? frame.contentDocument! : document;
      [...doc.querySelectorAll('p')].find(p => p.textContent === text)!.scrollIntoView({ block: 'start', behavior: 'instant' });
    }, line(index));
    await page.waitForTimeout(400);
  };
  const mode = (name: 'Page' | 'Text') => page.getByRole('button', { name, exact: true }).click();
  const link = () => page.locator('iframe[title]').count().then(count => count
    ? page.frameLocator('iframe[title]').getByRole('link', { name: 'Continue reading' }) : page.locator('main').getByRole('link', { name: 'Continue reading' }));
  try {
    await page.goto(origin);
    const address = page.getByLabel('Web address', { exact: true });
    await address.waitFor();
    assert((await address.boundingBox())!.x >= 16, 'The landing page needs side padding');

    await page.goto(`${origin}/${first}`);
    await atStart('Fresh load');
    await page.waitForTimeout(300);
    if (width < 640) {
      const host = page.getByRole('button', { name: /reader-fixtures\.example/ });
      const header = page.locator('header');
      const height = (await header.boundingBox())!.height;
      const notesLeft = (await page.getByRole('button', { name: 'Open notes' }).boundingBox())!.x;
      await host.click();
      const input = page.getByLabel('Current page URL');
      assert((await input.boundingBox())!.width > 250, 'Address editing needs room on a phone');
      assert.equal((await header.boundingBox())!.height, height);
      await input.press('Escape');
      await host.waitFor();
      assert.equal((await page.getByRole('button', { name: 'Open notes' }).boundingBox())!.x, notesLeft);
      await page.getByRole('button', { name: 'Open notes' }).click();
      const notes = page.getByRole('dialog', { name: 'Notes and discussions', exact: true });
      const tab = await notes.getByRole('tab', { name: 'Notes', exact: true }).boundingBox();
      const close = await notes.getByRole('button', { name: 'Close notes' }).boundingBox();
      assert(Math.abs((tab!.y + tab!.height / 2) - (close!.y + close!.height / 2)) < 4, 'Close must share the tab row');
      await notes.getByRole('button', { name: 'Close notes' }).click();
      assert(await page.getByRole('button', { name: 'Open notes' }).evaluate(el => el === document.activeElement));
    }

    await scrollToPassage(30);
    await mode('Text');
    await atPassage(30, 'Page to Text');
    await mode('Page');
    await atPassage(30, 'Text to Page');
    await (await link()).click();
    await page.waitForFunction(() => location.pathname === '/reader-fixtures.example/second-read');
    await atStart('Fresh navigation');
    await page.waitForTimeout(300);
    await scrollToPassage(12);
    imageDelay = 700;
    await page.goBack();
    await atPassage(30, 'Back');
    await page.waitForTimeout(1000);
    await atPassage(30, 'Back, after late images');
    await page.goForward();
    await atPassage(12, 'Forward');
    imageDelay = 0;
    await (await link()).click();
    await page.waitForFunction(() => location.pathname === '/reader-fixtures.example/long-read');
    await atStart('A link to an article read earlier');
    await page.waitForTimeout(300);

    // A reader who starts scrolling keeps their place.
    await scrollToPassage(40);
    await mode('Text');
    await atPassage(40, 'Page to Text again');
    await page.mouse.move(100, 400);
    await page.mouse.wheel(0, -1200);
    await page.waitForTimeout(300);
    const moved = (await passageTop(40))!;
    await page.locator('.reader-prose').evaluate(el => { (el as HTMLElement).style.paddingBottom = '40px'; });
    await page.waitForTimeout(300);
    assert(Math.abs((await passageTop(40))! - moved) < 30, 'Restoring must not fight the reader');

    // A real mouse drag over Text mode offers the quote.
    const box = await page.evaluate(() => {
      const scroller = document.querySelector('[data-reader-scroll]')!.getBoundingClientRect();
      const p = [...document.querySelectorAll('.reader-prose p')].find(p => { const r = p.getBoundingClientRect(); return r.top > scroller.top + 60 && r.bottom < scroller.bottom; })!;
      const r = p.getClientRects()[0];
      return { x: r.x, y: r.y, width: r.width };
    });
    await page.mouse.move(box.x + 2, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + Math.min(box.width, 300) - 2, box.y + 10, { steps: 8 });
    await page.mouse.up();
    const selected = await page.evaluate(() => getSelection()!.toString().trim());
    assert(selected.length > 5, 'The drag must select article text');
    await page.getByRole('button', { name: 'Quote selection', exact: true }).click();
    const quoting = page.getByRole('dialog', { name: 'Quote this page', exact: true });
    await quoting.locator('textarea').fill('Kept without its quote');
    await quoting.getByRole('button', { name: 'Remove quote', exact: true }).click();
    const plain = page.getByRole('dialog', { name: 'Comment on this page', exact: true });
    assert.equal(await plain.locator('textarea').inputValue(), 'Kept without its quote');
    assert.equal(await plain.locator('blockquote').count(), 0);
    await page.keyboard.press('Escape');
    if (width < 1024) await page.keyboard.press('Escape');
    await mode('Page');

    // Changing one's mind before Text is ready keeps the document and the place in it.
    await page.frameLocator('iframe[title]').locator('#p20').waitFor();
    await page.waitForTimeout(300);
    await scrollToPassage(20);
    await page.getByRole('group', { name: 'Article appearance' }).evaluate(async group => {
      const [original, text] = group.querySelectorAll('button');
      text.click();
      await new Promise(resolve => requestAnimationFrame(resolve));
      original.click();
    });
    await atPassage(20, 'Text and straight back to Page');

    await mode('Text');
    for (const attempt of ['first', 'second']) {
      await page.locator('[data-reader-scroll]').evaluate(el => { el.scrollTop = 0; });
      await page.locator('main').getByRole('link', { name: 'Skip to passage fifty' }).click();
      await atPassage(50, `In-page link, ${attempt} click`);
      await page.waitForTimeout(200);
    }

    // A video has no reading mode, so it must not change the reader's.
    const visit = (path: string) => page.evaluate(href => {
      const anchor = Object.assign(document.createElement('a'), { href });
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    }, path);
    await visit('/www.youtube.com/watch?v=H4LosXgKX4g');
    await page.locator('iframe[src^="https://www.youtube-nocookie.com/"]').waitFor();
    assert.equal(await page.getByRole('group', { name: 'Article appearance' }).count(), 0);
    await visit('/reader-fixtures.example/second-read');
    await page.locator('.reader-prose').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('content-mode')), 'md');
    await mode('Page');

    const later = await context.newPage();
    await later.clock.install();
    await later.goto(`${origin}/${first}`);
    await later.frameLocator('iframe[title]').locator('#p1').waitFor();
    await later.clock.fastForward('16:00');
    offline = true;
    await later.getByRole('button', { name: 'Text', exact: true }).click();
    await later.locator('.reader-prose').or(later.getByRole('alert')).first().waitFor();
    await later.getByRole('button', { name: 'Page', exact: true }).click();
    await later.frameLocator('iframe[title]').locator('#p1').waitFor();
    offline = false;
    await later.close();

    const shared = await context.newPage();
    await shared.addInitScript(() => {
      localStorage.setItem('site-annotations-autoFetchEnabled', 'true');
      localStorage.setItem('site-annotations-domainSettings', JSON.stringify({ 'reader-fixtures.example': 'a' }));
    });
    await shared.goto(`${origin}/${first}?post=missing`);
    await shared.getByRole('tab', { name: 'Bluesky', exact: true, selected: true }).waitFor();
    await shared.getByText('No Bluesky posts yet', { exact: true }).waitFor();
    await shared.close();

    offline = true;
    await page.goto(`${origin}/`).catch(() => {});
    await page.getByLabel('Web address', { exact: true }).fill('reader-fixtures.example/offline');
    await page.getByRole('button', { name: 'Open page', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'This page couldn’t be loaded.' }).waitFor();
    assert.equal(await page.getByText('Failed to fetch').count(), 0);
    offline = false;

    // A frame that never exposes its document must not be polled forever.
    const stuck = await context.newPage();
    await stuck.addInitScript(() => {
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', { get: () => null });
      const request = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => {
        document.documentElement.dataset.frames = String(Number(document.documentElement.dataset.frames || 0) + 1);
        return request(callback);
      };
    });
    await stuck.goto(`${origin}/${first}`);
    await stuck.locator('iframe[title]').waitFor();
    await stuck.waitForTimeout(500);
    const frames = () => stuck.evaluate(() => Number(document.documentElement.dataset.frames || 0));
    const settled = await frames();
    await stuck.waitForTimeout(500);
    assert(await frames() - settled < 5, 'Article attachment must stop polling after load');
    await stuck.close();
    assert.deepEqual(failures, []);
    console.info(`PASS Reading ${width}px: reading position, Text mode quoting, landing and header layout, offline copy`);
  } catch (error) {
    await page.screenshot({ path: `test-results/reading-${width}-failed.png` }).catch(() => {});
    console.error('Reading flow failure', { width, url: page.url(), failures });
    throw error;
  } finally { await context.close(); }
}

async function until(check: () => Promise<boolean>, message: () => Promise<string>) {
  const deadline = Date.now() + 8000;
  while (!await check()) {
    if (Date.now() > deadline) assert.fail(await message());
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
try {
  for (const width of [1280, 390]) {
    for (const fixture of websiteOnly ? [] : readerFixtures) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const failures: string[] = [];
      const requests: string[] = [];
      page.on('pageerror', error => failures.push(error.message));
      reportPolicyViolations(page, failures);
      const quote = fixture.paragraphs.at(-1)!;
      const note: AnnotationView = {
        uri: 'at://did:plc:test/at.margin.highlight/fixture', collection: 'at.margin.highlight',
        via: 'margin', motivation: 'highlighting', author: { did: 'did:plc:test', handle: 'reader.test' },
        target: fixture.url, createdAt: '2026-01-01T00:00:00Z', labels: [], anchor: { kind: 'quote', exact: quote },
      };
      const shortComment: AnnotationView = { ...note, uri: `${note.uri}-short`, motivation: 'commenting',
        author: { did: 'did:plc:short', name: 'Short Reader' }, body: { kind: 'text', format: 'text/plain', text: 'Leave room for the next person to add something.' } };
      const longComment: AnnotationView = { ...shortComment, uri: `${note.uri}-long`,
        author: { did: 'did:plc:long', name: 'Long Reader' }, body: { kind: 'text', format: 'text/plain',
          text: 'The arrangement stays useful when people can change it together. '.repeat(24) } };
      const unplacedComment: AnnotationView = { ...shortComment, uri: `${note.uri}-unplaced`,
        anchor: { kind: 'quote', exact: 'This passage is absent from this version.' } };
      const bookmark: AnnotationView = { ...note, uri: `${note.uri}-saved`, motivation: 'bookmarking', anchor: { kind: 'page' } };
      const nextEssay = new URL('/next-essay', fixture.url).href;
      let releaseArena!: () => void;
      const arenaReady = new Promise<void>(resolve => { releaseArena = resolve; });
      // Force a real scroll without depending on the amount of synthetic prose.
      const archive = {
        ...fixture.archive,
        html: `<a href="${fixture.url}#last-paragraph">Jump to ending</a>` + fixture.archive.html.replace('<p', '<p onclick="parent.__sourceScriptRan=true"') + '<a href="#">Return to beginning</a><script>parent.__sourceScriptRan=true</script>'
          // Anchors named like DOM properties are ordinary link targets; an image so named is not.
          + '<p><a href="#title">Jump to title</a> <a href="#links">Jump to links</a></p><h2 id="title">Title section</h2><p><a name="links">Links section</a></p><img name="body" alt="">'
          + '<p>Readers who finish this page usually continue with the <a href="/next-essay">next essay</a> in the same series, or its <a href="https://www.are.na/someone/shelf">channel</a>.</p><map name="shelf"><area href="/next-essay" alt="Next essay" shape="rect" coords="0,0,1,1"></map>',
        css: `${fixture.archive.css || ''}\n#last-paragraph{margin-top:1200px}\n#title,a[name="links"]{display:block;margin-top:1500px}`,
      };
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
        requests.push(url.href);
        const json = (value: unknown) => route.fulfill({ json: value, headers: { 'Access-Control-Allow-Origin': '*' } });
        if (route.request().method() === 'OPTIONS' && url.origin === api) return route.fulfill({
          status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' },
        });
        if (url.origin === api) {
          if (url.pathname === '/api/archive' && url.searchParams.get('url') === fixture.url) return json(archive);
          if (url.searchParams.get('url') === nextEssay) return route.fulfill({ status: 503, json: { error: 'Unavailable fixture' }, headers: { 'Access-Control-Allow-Origin': '*' } });
          if (url.pathname === '/api/annotations/margin') return json({ items: [note, shortComment, longComment, unplacedComment, bookmark], skipped: 0 });
          if (url.pathname === '/api/arena/lookup') {
            await arenaReady;
            return json({ blocks: [{ id: 1, title: 'Saved page', kind: 'Link', channels: { state: 'ready', items: [{ slug: 'shared-reading', title: 'Shared reading', visibility: 'closed' }], hasMore: false } }], nextPage: null });
          }
        }
        if (url.origin === new URL(worker).origin && url.pathname === new URL(worker).pathname) return json({ posts: [] });
        if (url.href === 'https://www.are.na/someone/shelf') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Offline channel</title>' });
        if (url.origin === 'https://www.youtube-nocookie.com' && route.request().resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Offline player</title>' });
        failures.push(`Unexpected request: ${url.href}`);
        return route.abort();
      });
      try {
        await page.goto(`${origin}/${fixture.url}`);
        const iframe = page.locator('iframe[title]').first();
        await iframe.waitFor();
        const frame = page.frameLocator('iframe[title]').first();
        await frame.locator('aside[aria-label="3 notes on this passage"]').waitFor({ state: 'attached' });
        assert.equal(await frame.locator('aside[aria-label]').count(), 1, 'Same passage notes must share one host');
        const mark = frame.locator('aside[aria-label] .mark');
        const longVoice = frame.locator(`[data-note-id="${longComment.uri}"]`);
        assert.equal(await mark.getAttribute('aria-expanded'), 'false', 'Notes must wait to be asked for');
        const layout = () => iframe.evaluate(el => {
          const doc = (el as HTMLIFrameElement).contentDocument!;
          return [...doc.querySelectorAll('h1, h2, p, table, img, blockquote')].map(node => { const { top, left, width, height } = node.getBoundingClientRect(); return [top + doc.defaultView!.scrollY, left, width, height].map(Math.round).join(); });
        });
        const atRest = await layout();
        await iframe.evaluate(el => (el as HTMLIFrameElement).contentDocument!.querySelectorAll('aside[aria-label]').forEach(host => { (host as HTMLElement).style.display = 'none'; }));
        assert.deepEqual(atRest, await layout(), 'Closed notes must not move the article');
        await iframe.evaluate(el => (el as HTMLIFrameElement).contentDocument!.querySelectorAll('aside[aria-label]').forEach(host => { (host as HTMLElement).style.display = 'block'; }));
        await mark.scrollIntoViewIfNeeded();
        await mark.focus();
        const line = () => iframe.evaluate((el, text) => {
          const doc = (el as HTMLIFrameElement).contentDocument!;
          return Math.round([...doc.querySelectorAll('p, td, div')].filter(node => node.textContent!.includes(text.slice(0, 40))).at(-1)!.getBoundingClientRect().top);
        }, quote);
        const lineBefore = await line();
        await page.keyboard.press('Enter');
        await frame.locator(`[data-note-id="${shortComment.uri}"]`).waitFor();
        assert.equal(await mark.getAttribute('aria-expanded'), 'true');
        await page.screenshot({ path: `test-results/${fixture.id}-${width}-opened.png` });
        await page.keyboard.press('Escape');
        await longVoice.waitFor({ state: 'detached' });
        assert.equal(await line(), lineBefore, 'Closing must return to the exact line');
        assert(await mark.evaluate(el => el === (el.getRootNode() as ShadowRoot).activeElement), 'Closing must return focus to the mark');
        await iframe.evaluate(el => (el as HTMLIFrameElement).contentWindow!.scrollTo(0, 0));
        const content = await frame.locator('body').innerText();
        for (const paragraph of fixture.paragraphs) assert(content.replace(/\s+/g, ' ').includes(paragraph), `Missing article paragraph: ${paragraph}`);
        assert.equal(await iframe.getAttribute('sandbox'), 'allow-same-origin');
        assert.equal(await frame.locator('script, [onclick], [onerror]').count(), 0);
        assert.equal(await page.evaluate(() => '__sourceScriptRan' in window), false);
        const frameWidth = await iframe.evaluate(el => el.clientWidth);
        const sourceContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: frameWidth, height: 800 } });
        try {
          await sourceContext.route('**/*', route => route.abort());
          const source = await sourceContext.newPage();
          await source.setContent(`<!doctype html><html><head><style>${archive.css}</style></head><body>${archive.html}</body></html>`);
          await source.evaluate(attrs => {
            // The unsanitized comparison page contains <img name="body">, which replaces document.body there.
            for (const [el, values] of [[document.documentElement, attrs.html], [document.querySelector('body')!, attrs.body]] as const) {
              for (const [name, value] of Object.entries(values || {})) el.setAttribute(name, value);
            }
          }, { html: archive.htmlAttrs, body: archive.bodyAttrs });
          const styles = (el: Element) => {
            const style = el.ownerDocument.defaultView!.getComputedStyle(el);
            return [style.color, style.backgroundColor, style.fontFamily, style.fontSize, style.lineHeight, style.textAlign];
          };
          for (const selector of ['body', 'h1', 'p']) {
            if (!await source.locator(selector).count()) continue;
            assert.deepEqual(await frame.locator(selector).first().evaluate(styles), await source.locator(selector).first().evaluate(styles), `${selector}: original typography/color changed`);
          }
        } finally { await sourceContext.close(); }
        const highlight = await iframe.evaluate((element) => {
          const doc = (element as HTMLIFrameElement).contentDocument!;
          const view = doc.defaultView! as Window & { CSS: typeof CSS };
          return [...(view.CSS.highlights.get('henry-notes') || [])].map(range => range.toString());
        });
        assert(highlight.includes(quote), 'The visible highlight must cover the expected passage');
        const before = await frame.locator('aside[aria-label] .mark').evaluate(el => el.getBoundingClientRect().top);
        assert(before > 800, 'Jump fixture must start outside the viewport');
        await page.screenshot({ path: `test-results/${fixture.id}-${width}-original.png` });
        await openNotes(page);
        const tabs = page.getByRole('tablist', { name: 'Discussion source' });
        const tabHeight = await tabs.locator('..').evaluate(el => el.getBoundingClientRect().height);
        await page.getByRole('tab', { name: 'Notes', exact: true }).focus();
        await page.keyboard.press('ArrowRight');
        await page.getByRole('tab', { name: 'Bluesky', exact: true, selected: true }).waitFor();
        assert.equal(await tabs.locator('..').evaluate(el => el.getBoundingClientRect().height), tabHeight, 'Source changes must not move the header');
        await page.keyboard.press('End');
        await page.getByRole('tab', { name: 'Are.na', exact: true, selected: true }).waitFor();
        await page.keyboard.press('Home');
        await page.getByRole('tab', { name: 'Notes', exact: true, selected: true }).waitFor();
        assert.equal(await page.getByText('Unplaced', { exact: true }).count(), 1);
        await page.getByText('Saved by 1 person', { exact: true }).click();
        await page.getByRole('list', { name: 'People who saved this page' }).getByRole('link').first().waitFor();
        assert.equal(await page.getByRole('list', { name: 'People who saved this page' }).getByRole('link').count(), 1);
        if (width < 1024) {
          await page.keyboard.press('Escape');
          assert(await page.getByRole('button', { name: 'Open notes', exact: true }).evaluate(el => el === document.activeElement));
          await page.getByRole('button', { name: 'Open notes', exact: true }).click();
        }
        await page.getByRole('button', { name: 'Show passage in article', exact: true }).first().click();
        await page.waitForFunction(() => {
          const frame = document.querySelector('iframe') as HTMLIFrameElement;
          const note = frame?.contentDocument?.querySelector('aside[aria-label]')?.shadowRoot?.querySelector('[data-note-id]');
          if (!note) return false;
          const rect = note.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= frame.clientHeight;
        });
        if (width < 1024) assert.equal(await page.getByRole('button', { name: 'Open notes', exact: true }).getAttribute('aria-expanded'), 'false');
        await page.waitForFunction(() => document.activeElement?.tagName === 'IFRAME');
        assert(await iframe.evaluate(el => el === document.activeElement), 'Passage jumps must focus the article');
        const focusSurvives = await iframe.evaluate(async el => {
          const doc = (el as HTMLIFrameElement).contentDocument!;
          const note = () => doc.querySelector('aside[aria-label]')!.shadowRoot!;
          const before = note();
          doc.defaultView!.dispatchEvent(new Event('resize'));
          for (let turn = 0; turn < 40 && note() === before; turn++) await new Promise(resolve => setTimeout(resolve, 25));
          return note() !== before && Boolean((note().activeElement as HTMLElement | null)?.dataset.noteId);
        });
        assert(focusSurvives, 'Redrawing the notes must keep the reader on the one they opened');
        const loadedSrc = await iframe.getAttribute('src');
        await frame.getByRole('link', { name: 'Jump to ending', exact: true }).click();
        await page.waitForFunction(() => location.hash === '#last-paragraph');
        assert.equal(await iframe.getAttribute('src'), loadedSrc, 'Absolute source fragments must stay in the loaded article');
        await frame.getByRole('link', { name: 'Return to beginning', exact: true }).click();
        await page.waitForFunction(() => !location.hash);
        assert.equal(await iframe.evaluate(el => (el as HTMLIFrameElement).contentWindow!.scrollY), 0);
        await page.goBack();
        await page.waitForFunction(() => location.hash === '#last-paragraph');
        await page.waitForFunction(() => (document.querySelector('iframe') as HTMLIFrameElement)?.contentWindow!.scrollY > 0);
        await page.goForward();
        await page.waitForFunction(() => !location.hash);
        await page.waitForFunction(() => (document.querySelector('iframe') as HTMLIFrameElement)?.contentWindow!.scrollY === 0);
        await frame.getByRole('link', { name: 'Jump to ending', exact: true }).click();
        const scrollBeforeContext = await iframe.evaluate(el => (el as HTMLIFrameElement).contentWindow!.scrollY);
        await openNotes(page);
        await page.getByRole('tab', { name: 'Are.na', exact: true }).click();
        releaseArena();
        await page.getByRole('link', { name: 'Shared reading', exact: true }).waitFor();
        assert.equal(await frame.locator('.arena-channel-link').count(), 0);
        assert.equal(await iframe.getAttribute('src'), loadedSrc, 'Sidebar discovery must retain the current document');
        const scrollAfterContext = await iframe.evaluate(el => (el as HTMLIFrameElement).contentWindow!.scrollY);
        assert(Math.abs(scrollAfterContext - scrollBeforeContext) <= 2, `Late context must retain reading position (${scrollBeforeContext} → ${scrollAfterContext})`);
        await page.getByRole('tab', { name: 'Notes', exact: true }).click();
        await page.locator('.note-attribution').filter({ hasText: 'Long Reader' }).getByRole('button', { name: 'Show passage in article', exact: true }).click();
        assert(await longVoice.isVisible(), 'Jump must open the selected comment in a group');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Reader chrome overflows on mobile');
        await page.screenshot({ path: `test-results/${fixture.id}-${width}-jump.png` });
        await page.getByRole('button', { name: 'Text', exact: true }).click();
        await page.locator('iframe[title]').waitFor({ state: 'detached' });
        await page.locator('p').filter({ hasText: quote }).first().waitFor();
        const textParagraphs = await page.locator('p').allTextContents();
        for (const paragraph of fixture.paragraphs) assert(textParagraphs.some(text => text.replace(/\s+/g, ' ').trim() === paragraph), `Text mode lost paragraph: ${paragraph}`);
        await page.locator('main aside[aria-label="3 notes on this passage"]').waitFor({ state: 'attached' });
        assert.equal(await page.locator('main aside[aria-label]').count(), 1, 'Text mode must group and place the same notes');
        await openNotes(page);
        await page.getByRole('button', { name: 'Show passage in article', exact: true }).first().click();
        await page.waitForFunction(() => {
          const host = document.querySelector('main aside[aria-label]');
          return !!(host?.shadowRoot?.activeElement as HTMLElement)?.dataset.noteId;
        }).catch(() => assert.fail('Text mode passage jump must focus its note'));
        const drift = await page.locator('[data-reader-scroll]').evaluate((scroller, text) => {
          const article = scroller.querySelector<HTMLElement>('.reader-prose')!;
          const gap = () => scroller.querySelector('aside[aria-label]')!.shadowRoot!.querySelector('.mark')!.getBoundingClientRect().top
            - [...article.querySelectorAll('p')].find(node => node.textContent!.includes(text))!.getBoundingClientRect().top;
          article.style.paddingBottom = '3000px';
          scroller.scrollTop = 0;
          const before = gap();
          scroller.scrollTop = 200;
          const moved = Math.round(gap() - before);
          article.style.paddingBottom = '';
          return moved + (scroller.scrollTop ? 0 : 1000);
        }, quote);
        assert.equal(drift, 0, 'Text mode notes must scroll with their passage');
        const textHighlight = await page.evaluate(() => [...(CSS.highlights.get('henry-notes') || [])].map(range => range.toString()));
        assert(textHighlight.includes(quote), 'Text mode must retain passage highlighting');
        assert.equal(requests.filter(url => new URL(url).pathname === '/api/archive').length, 1, 'Text mode must reuse the archive');
        await page.screenshot({ path: `test-results/${fixture.id}-${width}-text.png` });
        await page.getByRole('button', { name: 'Page', exact: true }).click();
        await page.frameLocator('iframe[title]').locator('p').filter({ hasText: quote }).first().waitFor();
        const restoredFrame = page.locator('iframe[title]');
        const restoredSrc = await restoredFrame.getAttribute('src');
        assert(restoredSrc?.startsWith('blob:'), 'Returning to original mode must initialize the article frame');
        await page.setViewportSize({ width: width === 390 ? 1280 : 390, height: 900 });
        await page.frameLocator('iframe[title]').locator('p').filter({ hasText: quote }).first().waitFor();
        assert.equal(await restoredFrame.getAttribute('src'), restoredSrc, 'Resizing must preserve the article document');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Reader chrome overflows after resizing');
        await page.setViewportSize({ width, height: 900 });
        assert.equal(requests.filter(url => new URL(url).pathname === '/api/archive').length, 1, 'Mode switching and resizing must reuse the archive');
        if (fixture === readerFixtures[0]) {
          await page.goto(`${origin}/${fixture.url}#last-paragraph`);
          const sourceFragmentVisible = () => {
            const frame = document.querySelector('iframe') as HTMLIFrameElement;
            const target = frame?.contentDocument?.getElementById('last-paragraph');
            const rect = target?.getBoundingClientRect();
            return rect && frame.contentWindow!.scrollY > 0 && rect.top < frame.clientHeight && rect.bottom > 0;
          };
          await page.waitForFunction(sourceFragmentVisible);
          const fragmentRequests = requests.filter(url => new URL(url).pathname === '/api/archive').length;
          await page.getByRole('button', { name: 'Text', exact: true }).click();
          await page.locator('#henry-text-last-paragraph').waitFor();
          await page.waitForFunction(() => {
            const rect = document.getElementById('henry-text-last-paragraph')?.getBoundingClientRect();
            return rect && rect.top < innerHeight && rect.bottom > 0;
          });
          assert.equal(new URL(page.url()).hash, '#last-paragraph', 'Mode changes must preserve the source fragment');
          await page.getByRole('button', { name: 'Page', exact: true }).click();
          await page.waitForFunction(sourceFragmentVisible);
          const fragmentFrame = page.locator('iframe[title]');
          const fragmentSrc = await fragmentFrame.getAttribute('src');
          await page.evaluate(() => { location.hash = 'missing-section'; });
          await page.waitForFunction(() => location.hash === '#missing-section');
          await fragmentFrame.evaluate(el => (el as HTMLIFrameElement).contentWindow!.scrollTo(0, 0));
          await page.goBack();
          await page.waitForFunction(sourceFragmentVisible);
          assert.equal(await fragmentFrame.getAttribute('src'), fragmentSrc, 'Fragment history must keep the loaded document');
          assert.equal(requests.filter(url => new URL(url).pathname === '/api/archive').length, fragmentRequests, 'Fragment history and mode changes must reuse the archive');
          for (const anchor of ['title', 'links']) {
            await fragmentFrame.evaluate(el => (el as HTMLIFrameElement).contentWindow!.scrollTo(0, 0));
            await page.frameLocator('iframe[title]').getByRole('link', { name: `Jump to ${anchor}` }).click();
            await page.waitForFunction(name => {
              const frame = document.querySelector('iframe[title]') as HTMLIFrameElement;
              const doc = frame.contentDocument!;
              const rect = (doc.getElementById(name) || doc.getElementsByName(name)[0])?.getBoundingClientRect();
              // The last anchor cannot reach the top of the frame; being scrolled into view is the jump.
              return location.hash === `#${name}` && frame.contentWindow!.scrollY > 1000 && rect && rect.top >= -1 && rect.bottom <= frame.clientHeight + 1;
            }, anchor, { timeout: 5000 }).catch(() => assert.fail(`A link to #${anchor} must jump to that anchor in the original layout`));
          }
          assert.deepEqual(await fragmentFrame.evaluate(el => {
            const doc = (el as HTMLIFrameElement).contentDocument!;
            return [doc.body.localName, typeof doc.title, doc.links instanceof (doc.defaultView as Window & typeof globalThis).HTMLCollection];
          }), ['body', 'string', true], 'Article markup must not replace properties of the frame document');
          const inReader = (path: string) => page.waitForFunction(expected => location.pathname === expected, path, { timeout: 5000 });
          const nextEssayPath = `/${nextEssay.slice('https://'.length)}`;
          await fragmentFrame.evaluate(el => (el as HTMLIFrameElement).contentDocument!.querySelector('area')!.click());
          await inReader(nextEssayPath).catch(() => assert.fail('An image-map link must open its destination in the reader'));
          await page.goBack();
          await page.frameLocator('iframe[title]').locator('p').filter({ hasText: quote }).first().waitFor();
          await page.getByRole('button', { name: 'Text', exact: true }).click();
          const beforeChannel = page.url();
          const channelTab = page.waitForEvent('popup');
          await page.locator('main').getByRole('link', { name: 'channel', exact: true }).click();
          const channel = await channelTab;
          await channel.waitForLoadState();
          assert.equal(channel.url(), 'https://www.are.na/someone/shelf');
          assert.equal(await channel.evaluate(() => window.opener), null);
          await channel.close();
          assert.equal(page.url(), beforeChannel, 'An Are.na link must leave the reader where it is');
          await page.locator('main').getByRole('link', { name: 'next essay', exact: true }).click();
          await inReader(nextEssayPath).catch(() => assert.fail('A Text mode link must open its destination in the reader'));
          await page.goto(`${origin}/https://www.youtube.com/watch?v=H4LosXgKX4g`);
          const player = page.locator('iframe[src*="youtube-nocookie.com/embed/H4LosXgKX4g"]');
          await player.waitFor();
          // Allow delayed effects/loaders to run: opening a video must stay quiet.
          await page.waitForTimeout(800);
          assert.equal(requests.filter(url => new URL(url).pathname === '/api/youtube/transcript').length, 0, 'Video must not request an automatic transcript');
          assert.equal(await page.getByRole('status').filter({ hasText: /transcript/i }).count(), 0);
          assert.equal(await page.getByRole('alert').count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Copy', exact: true }).count(), 0);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Video layout overflows mobile');
          await page.screenshot({ path: `test-results/${fixture.id}-${width}-video.png` });
          await page.reload();
          await player.waitFor();
          await page.waitForTimeout(800);
          assert.equal(requests.filter(url => new URL(url).pathname === '/api/youtube/transcript').length, 0, 'Reload must not request an automatic transcript');
        }
        assert.deepEqual(failures, []);
        console.info(`PASS ${fixture.name} ${width}px: source fidelity, grouped notes, both view jumps, keyboard tabs, late context`);
      } catch (error) {
        const focus = await page.evaluate(() => {
          const host = document.querySelector('main aside[aria-label]');
          return { active: document.activeElement?.outerHTML.slice(0, 500), noteActive: host?.shadowRoot?.activeElement?.outerHTML,
            articleInert: document.querySelector('main')?.closest('[inert]')?.outerHTML.slice(0, 100) };
        }).catch(() => null);
        await page.screenshot({ path: `test-results/${fixture.id}-${width}-failure.png` }).catch(() => {});
        throw new Error(`${fixture.name} ${width}px: ${String(error)}\nFocus: ${JSON.stringify(focus)}\n${failures.join('\n')}`, { cause: error });
      } finally { releaseArena(); await context.close(); }
    }
    await firstLookFlows(width);
    await websiteFlows(width);
    await readingFlows(width);
  }
} finally {
  await browser.close();
  await server.stop(true);
}
