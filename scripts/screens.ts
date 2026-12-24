/**
 * Photographs every screen of the reader and the extension panel with invented data.
 *
 *   bun scripts/screens.ts [--out test-results/screens] [--only id,id] [--view desktop-light,phone-dark]
 *
 * Every request that leaves the dev server is answered here, so no account or live service is touched.
 * Writes one PNG and one control list per state and view, plus screens.json with the counts.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type BrowserContext, type Page, type Route } from 'playwright';
import type { AnnotationView } from '../src/lib/annotations/margin';
import { blueskySearchUrl } from '../src/lib/api-config';
import { readerFixtures } from '../tests/fixtures/reader';

const flag = (name: string) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const root = resolve(import.meta.dir, '..');
const out = resolve(flag('out') ?? 'test-results/screens');
const only = flag('only')?.split(',');
const onlyViews = flag('view')?.split(',');
await mkdir(out, { recursive: true });

const freePort = () => { const probe = Bun.serve({ port: 0, fetch: () => new Response() }); const { port } = probe; void probe.stop(true); return port!; };
const apiPort = freePort();
const webPort = freePort();
const api = `http://localhost:${apiPort}`;
const origin = `http://127.0.0.1:${webPort}`;
const servers = [
  Bun.spawn(['bun', 'api/server.ts'], { cwd: root, stdout: 'ignore', stderr: 'ignore',
    env: { ...process.env, API_PORT: String(apiPort), ARCHIVE_CACHE_PATH: `${out}/.cache/archive-snapshots.db` } }),
  Bun.spawn(['node_modules/.bin/vite', '--config', 'henry-ink/vite.config.ts', '--port', String(webPort), '--strictPort'], {
    cwd: root, stdout: 'ignore', stderr: 'ignore', env: { ...process.env, VITE_API_URL: api } }),
];
await mkdir(`${out}/.cache`, { recursive: true });
for (const url of [origin, api]) {
  for (let tries = 0; !await fetch(url).then(() => true, () => false); tries++) {
    if (tries > 100) throw new Error(`${url} did not start`);
    await Bun.sleep(100);
  }
}

const fixture = readerFixtures[0];
const source = fixture.url;
const quoted = fixture.paragraphs.at(-1)!;
const passage = fixture.paragraphs[1].split('. ')[0];
const longComment = 'The arrangement stays useful when people can change it together. '.repeat(14).trim();

const picture = (hue: number, label = '') => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="hsl(${hue} 32% 62%)"/><text x="40" y="54" font-size="38" text-anchor="middle" fill="white" font-family="Georgia">${label}</text></svg>`)}`;
const landscape = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420"><rect width="800" height="420" fill="#cfd8cf"/><rect y="260" width="800" height="160" fill="#7f9179"/><circle cx="620" cy="110" r="48" fill="#f3e5c0"/></svg>')}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const person = (name: string, hue: number) => ({ did: `did:plc:${name.toLowerCase()}`, handle: `${name.toLowerCase()}.example`, displayName: `${name} Vale`, avatar: picture(hue, name[0]) });
const mira = person('Mira', 24);
const sol = person('Sol', 150);
const alex = person('Alex', 210);
const cid = `bafyrei${'a'.repeat(52)}`;

const post = (rkey: string, author: typeof mira, text: string, more: Record<string, unknown> = {}) => ({
  uri: `at://${author.did}/app.bsky.feed.post/${rkey}`, cid: `cid-${rkey}`, author, indexedAt: ago(6), likeCount: 12, replyCount: 0, repostCount: 3,
  record: { $type: 'app.bsky.feed.post', createdAt: ago(6), text }, ...more,
});
const external = (uri: string, title: string, description: string, thumb?: string) => ({ $type: 'app.bsky.embed.external#view', external: { uri, title, description, thumb } });
const linkText = 'A good companion to this: example.org/quiet-tools @sol.example #workshops';
const posts = [
  post('quote', mira, `> ${quoted}\n\nLeave room for another reader. This is the line I keep coming back to.`, { likeCount: 128, replyCount: 2, repostCount: 31 }),
  post('links', sol, linkText, { likeCount: 41, record: { $type: 'app.bsky.feed.post', createdAt: ago(9), text: linkText, facets: [
    { index: { byteStart: 26, byteEnd: 49 }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.org/quiet-tools' }] },
    { index: { byteStart: 50, byteEnd: 62 }, features: [{ $type: 'app.bsky.richtext.facet#mention', did: sol.did }] },
    { index: { byteStart: 63, byteEnd: 73 }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'workshops' }] },
  ] }, embed: external('https://example.org/quiet-tools', 'Quiet tools', 'Notes on keeping a workshop that explains itself.', landscape) }),
  post('image', alex, 'We tried this at the studio last spring.', { likeCount: 17, indexedAt: ago(30), embed: { $type: 'app.bsky.embed.images#view', images: [{ thumb: landscape, fullsize: 'https://images.example/full.png', alt: 'A shelf beside a workbench' }] } }),
  post('record', mira, 'Still true a year later.', { indexedAt: ago(80), embed: { $type: 'app.bsky.embed.record#view', record: { $type: 'app.bsky.embed.record#viewRecord', uri: `at://${sol.did}/app.bsky.feed.post/older`, cid, author: sol, indexedAt: ago(9000), value: { $type: 'app.bsky.feed.post', text: 'Labels are invitations, not instructions.', createdAt: ago(9000) } } } }),
  post('video', sol, 'Short clip of the outline trick.', { likeCount: 0, repostCount: 0, embed: { $type: 'app.bsky.embed.video#view', cid, playlist: 'https://video.example/a.m3u8' } }),
  post('blocked', alex, 'Quoting an account that is not available.', { embed: { $type: 'app.bsky.embed.record#view', record: { $type: 'app.bsky.embed.record#viewNotFound', uri: 'at://did:plc:x/app.bsky.feed.post/y', notFound: true } } }),
];
const reply = (rkey: string, author: typeof mira, text: string, replies: unknown[] = []) => ({ $type: 'app.bsky.feed.defs#threadViewPost', post: post(rkey, author, text, { likeCount: 4, repostCount: 0 }), replies });
const thread = { $type: 'app.bsky.feed.defs#threadViewPost', post: posts[0], replies: [
  reply('r1', sol, 'The blank label is the best part of the whole piece.', [reply('r2', mira, 'It is. Someone always fills it within a week.', [reply('r3', alex, 'Ours lasted two days.')])]),
  reply('r4', alex, 'Copied this for the garden shed.'),
] };
const profile = { ...mira, description: 'Reads slowly and writes in the margins.\nWorkshops, notebooks, trains.', followersCount: 1204, followsCount: 318, postsCount: 2210 };

const note = (id: string, name: string, more: Partial<AnnotationView>): AnnotationView => ({
  uri: `at://did:plc:${id}/at.margin.note/${id}`, collection: 'at.margin.annotation', via: 'margin', motivation: 'commenting',
  author: { did: `did:plc:${id}`, name }, target: source, createdAt: ago(50), labels: [], anchor: { kind: 'quote', exact: quoted }, ...more,
});
const text = (value: string) => ({ body: { kind: 'text' as const, format: 'text/plain', text: value } });
const notes = [
  note('n1', 'Mira Vale', text('Leave room for the next person to add something.')),
  note('n2', 'Sol Vale', text(longComment)),
  note('n3', 'Alex Vale', { ...text('This line was reworded after I first read it.'), anchor: { kind: 'quote', exact: 'This passage is absent from this version.' } }),
  note('n4', 'Mira Vale', { motivation: 'highlighting', collection: 'at.margin.highlight', anchor: { kind: 'quote', exact: passage } }),
  note('n5', 'Sol Vale', { motivation: 'highlighting', collection: 'network.cosmik.card', anchor: { kind: 'quote', exact: passage } }),
  note('n6', 'Alex Vale', { motivation: 'bookmarking', anchor: { kind: 'page' } }),
  note('n7', 'Mira Vale', { motivation: 'bookmarking', collection: 'network.cosmik.card', anchor: { kind: 'page' } }),
];

const channel = (slug: string, title: string, visibility: string, blockCount: number, description?: string) => ({ slug, title, visibility, blockCount, description, owner: { name: 'Alex Vale', slug: 'alex' } });
const arena = { nextPage: 2, blocks: [
  { id: 101, title: 'Saved page', sourceTitle: fixture.archive.title, kind: 'Link', previewUrl: 'https://images.are.na/preview.svg', creator: { name: 'Mira Vale', slug: 'mira' }, createdAt: '2022-04-04T18:41:08.612Z',
    excerpt: 'A small library grows around a page: references, connections, and the people who notice them.', channels: { state: 'ready', hasMore: false, items: [
      channel('shared-reading', 'Shared reading', 'public', 1214, 'Essays, experiments, and tools for thinking together.'), channel('workshop', 'Workshop', 'closed', 37)] } },
  { id: 102, title: 'On labels', kind: 'Text', creator: { name: 'Alex Vale', slug: 'alex' }, createdAt: '2023-06-12T09:00:00Z',
    excerpt: 'The most useful marginalia points beyond the page. A collection becomes another way into an idea.', channels: { state: 'ready', hasMore: false, items: [] } },
] };

type Answer = 'full' | 'empty' | 'slow' | 'fail';
interface Scenario {
  archive?: number | 'ok' | 'slow' | 'bare' | 'busy';
  notes?: Answer; bluesky?: Answer | 'login'; arena?: Answer; thread?: Answer; profile?: Answer | 'private';
  offline?: boolean;
  signedIn?: boolean | 'failing' | 'posting';
  storage?: Record<string, unknown>;
  noScript?: boolean; largeText?: boolean;
  extension?: { url?: string; stored?: Record<string, unknown>; selection?: string };
}

const never = () => new Promise<never>(() => {});
async function answer(route: Route, scenario: Scenario) {
  const request = route.request();
  const url = new URL(request.url());
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  const json = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: cors });
  const respond = (kind: Answer, full: unknown, empty: unknown) => kind === 'slow' ? never() : kind === 'fail' ? json({ error: 'Unavailable' }, 503) : json(kind === 'full' ? full : empty);
  if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (scenario.offline) return route.abort('internetdisconnected');
  if (url.pathname === '/api/archive') {
    const kind = scenario.archive ?? 'ok';
    if (kind === 'slow') return never();
    if (kind === 'busy') return route.fulfill({ status: 429, json: {}, headers: { ...cors, 'Access-Control-Expose-Headers': 'Retry-After', 'Retry-After': '14' } });
    if (typeof kind === 'number') return json({ error: 'Unavailable' }, kind);
    const target = url.searchParams.get('url')!;
    return json(kind === 'bare'
      ? { html: '<div id="root"></div>', title: 'An app', textContent: '', css: '', strippedScripts: true, url: target, resolvedUrl: target }
      : { ...fixture.archive, strippedScripts: true, url: target, resolvedUrl: target });
  }
  if (url.pathname === '/api/annotations/margin') return respond(scenario.notes ?? 'full', { items: notes, skipped: 1 }, { items: [], skipped: 0 });
  if (url.pathname === '/api/arena/lookup') return respond(scenario.arena ?? 'full', arena, { blocks: [], nextPage: null });
  if (url.hostname === 'images.are.na') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#eee9df"/><path d="M18 30h84M18 46h60M18 64h84" stroke="#555f48" stroke-width="3"/></svg>' });
  if (url.origin === new URL(blueskySearchUrl).origin) return scenario.bluesky === 'login' ? json({}, 401) : respond(scenario.bluesky ?? 'full', { posts }, { posts: [] });
  if (url.pathname === '/xrpc/app.bsky.feed.getPostThread') return respond(scenario.thread ?? 'full', { thread }, { thread: { ...thread, replies: [] } });
  if (url.pathname === '/xrpc/app.bsky.actor.getProfile') return scenario.profile === 'private'
    ? json({ ...profile, labels: [{ val: '!no-unauthenticated', src: profile.did, uri: '', cts: ago(1) }] }) : respond(scenario.profile ?? 'full', profile, profile);
  if (url.pathname === '/xrpc/app.bsky.feed.getAuthorFeed') return respond(scenario.profile === 'private' ? 'empty' : scenario.profile ?? 'full',
    { feed: [{ post: { ...posts[0], embed: external(source, fixture.archive.title, '') } }, { post: { ...posts[0], uri: `${posts[0].uri}2`, cid: 'cid-2', indexedAt: ago(700), record: { $type: 'app.bsky.feed.post', createdAt: ago(700), text: '> Labels are invitations to begin.\n\nPinned above my desk.' }, embed: external('https://example.org/quiet-tools', 'Quiet tools', 'Notes on keeping a workshop that explains itself.') } }] }, { feed: [] });
  return route.abort();
}

const module = (path: string) => `/@fs${root}/${path}`;

/** Fills the app's own session signal; nothing is signed in and nothing leaves the page. */
async function pretendSignedIn(page: Page, mode: Scenario['signedIn']) {
  await page.evaluate(async ({ oauth, mode, profile, posts, thread }) => {
    localStorage.setItem(`bskyUserHandle_${profile.did}`, profile.handle);
    localStorage.setItem(`bskyUserAvatar_${profile.did}`, profile.avatar);
    const { atCuteState } = await import(oauth);
    atCuteState.value = { agent: {}, session: { info: { sub: profile.did } }, rpc: {
      get: async (name: string) => ({ ok: true, data: name.endsWith('searchPosts') ? { posts } : name.endsWith('getPostThread') ? { thread } : name.endsWith('getAuthorFeed') ? { feed: [] } : profile }),
      post: () => mode === 'posting' ? new Promise(() => {}) : Promise.resolve({ ok: false, data: { error: 'Unavailable' } }),
    } };
  }, { oauth: module('src/lib/oauth.ts'), mode, profile, posts, thread });
}

async function openExtension(context: BrowserContext, page: Page, { url = source, stored = {}, selection }: NonNullable<Scenario['extension']>) {
  await context.addInitScript(({ url, stored, selection }) => {
    const event = { addListener() {} };
    const area = () => { const data: Record<string, unknown> = { ...stored }; return { get: async (key: string) => key in data ? { [key]: data[key] } : {}, set: async (items: object) => { Object.assign(data, items); }, remove: async () => {}, onChanged: event }; };
    const tab = { id: 1, url, title: 'A shelf for shared tools' };
    (window as unknown as { browser: unknown }).browser = {
      runtime: { id: 'screens', sendMessage: async (message: { type: string }) => message.type === 'TAKE_SELECTION' && selection ? { tabId: tab.id, selection } : null, onMessage: event },
      tabs: { query: async () => [tab], get: async () => tab, onActivated: event, onUpdated: event },
      windows: { getCurrent: async () => ({ id: 1 }) }, storage: { local: area(), sync: area() }, identity: { launchWebAuthFlow: async () => undefined },
    };
  }, { url, stored, selection });
  await page.route(`${origin}/screens-panel.html`, async route => route.fulfill({ contentType: 'text/html',
    body: (await Bun.file(`${root}/extension/entrypoints/sidepanel.html`).text()).replace('../../src/components/Sidepanel.tsx', module('src/components/Sidepanel.tsx')) }));
  await page.goto(`${origin}/screens-panel.html`);
}

async function openSelectionPopup(page: Page) {
  await page.route(`${origin}/screens-page.html`, route => route.fulfill({ contentType: 'text/html',
    body: `<!doctype html><html lang="en"><body style="margin:0;padding:72px 24px;font:18px/1.6 Georgia">A visitor could see <mark style="background:#b4d5fe">what was available</mark> before asking anyone for help.<div id="host"></div></body></html>` }));
  await page.goto(`${origin}/screens-page.html`);
  await page.evaluate(async ({ popup, css }) => {
    const compiled = await (await fetch(popup)).text();
    const runtime = /from "([^"]*preact_jsx[^"]*)"/.exec(compiled)![1];
    const [{ default: Popup }, { jsxDEV, jsx }, { default: styles }] = await Promise.all([import(popup), import(runtime), import(`${css}?inline`)]);
    const { render } = await import(runtime.replace(/preact_jsx[\w-]*\.js/, 'preact.js'));
    const shadow = document.getElementById('host')!.attachShadow({ mode: 'open' });
    // WXT mounts it the same way: :root becomes :host, and @property only works in the document.
    const registered = /(\s*@property[\s\S]*?{[\s\S]*?})/g;
    const page = document.head.appendChild(document.createElement('style'));
    page.textContent = [...(styles as string).matchAll(registered)].map(match => match[0]).join('');
    shadow.innerHTML = `<style>${(styles as string).replaceAll(':root', ':host').replace(registered, '')}</style><div></div>`;
    const props = { position: { value: { top: 24, left: 150 } }, actions: [{ title: 'Quote', shortcut: 'q', icon: '\u{1F4AC}', onClick() {} }] };
    render((jsx ?? jsxDEV)(Popup, props), shadow.lastElementChild!);
  }, { popup: module('extension/entrypoints/popup.content/MultiButtonSelectionPopup.tsx'), css: module('extension/entrypoints/styles.css') });
}

interface View { id: string; width: number; height: number; dark: boolean; phone: boolean }
const views: View[] = [true, false].flatMap(phone => [false, true].map(dark => ({
  id: `${phone ? 'phone' : 'desktop'}-${dark ? 'dark' : 'light'}`, dark, phone, width: phone ? 390 : 1280, height: phone ? 844 : 800 })));

const reader = `/${source}`;
type Tab = 'Notes' | 'Bluesky' | 'Are.na';
interface Shot { page: Page; view: View }
interface State { id: string; area: string; title: string; path?: string; scenario?: Scenario; views?: string[]; act?: (shot: Shot) => Promise<unknown>; popup?: string; load?: 'panel' | 'selection' }

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const openTab = async ({ page, view }: Shot, name: Tab) => {
  if (view.phone) await button(page, 'Open notes').click();
  await page.getByRole('tab', { name, exact: true }).click();
};
const tab = (name: Tab, settled: string | RegExp) => async (shot: Shot) => {
  await openTab(shot, name);
  await shot.page.getByText(settled).filter({ visible: true }).first().waitFor();
};
const compose = async (shot: Shot, name: string | RegExp = /^Add (a|your) comment$/) => {
  await openTab(shot, 'Bluesky');
  await button(shot.page, name).click();
  await shot.page.getByRole('dialog', { name: /this page/ }).waitFor();
};
const selectText = async ({ page }: Shot) => {
  await button(page, 'Text').click();
  await page.locator('.reader-prose p').first().waitFor();
  // A late render can drop the first selection.
  for (let tries = 0; tries < 10 && !await button(page, 'Quote selection').isVisible(); tries++) {
    await page.evaluate(() => { const range = document.createRange(); range.selectNodeContents(document.querySelector('.reader-prose p')!); getSelection()!.removeAllRanges(); getSelection()!.addRange(range); });
    await page.waitForTimeout(250);
  }
};
const settings = (page: Page) => button(page, /^Settings/).click();
const seen = { 'last-seen-version': '0.0.11' };
const allowed = { ...seen, domainSettings: { 'reader-fixtures.example': 'a', 'example.org': 'a', 'mail.example': 'b' } };
const panel = (id: string, title: string, extension: Scenario['extension'], act?: State['act'], scenario: Scenario = {}, popup?: string): State =>
  ({ id: `ext-${id}`, area: 'Extension', title, load: 'panel', scenario: { ...scenario, extension }, act, popup, views: ['phone-light', 'phone-dark'] });

const states: State[] = [
  { id: 'home', area: 'Home', title: 'Home', path: '/' },
  { id: 'home-large-text', area: 'Home', title: 'Home, text at 200%', path: '/', scenario: { largeText: true }, views: ['phone-light'] },
  { id: 'home-invalid', area: 'Home', title: 'Home, address not understood', path: '/', act: async ({ page }) => { await page.getByLabel('Web address').fill('not a page'); await button(page, 'Open page').click(); } },
  { id: 'home-bookmarklet', area: 'Home', title: 'Home, bookmarklet pressed', path: '/', popup: 'system alert', views: ['desktop-light'], act: ({ page }) => page.getByText('→ henry.ink').click() },
  { id: 'home-no-script', area: 'Home', title: 'Home, JavaScript off', path: '/', scenario: { noScript: true } },

  { id: 'page', area: 'Reading', title: 'Page mode', path: reader, act: ({ page }) => page.frameLocator('iframe[title]').locator('#last-paragraph').waitFor() },
  { id: 'page-inline-notes', area: 'Reading', title: 'Page mode, notes in the article', path: reader, act: async ({ page }) => { const frame = page.frameLocator('iframe[title]'); await frame.locator('aside').last().waitFor(); await frame.locator('#last-paragraph').evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { id: 'text', area: 'Reading', title: 'Text mode', path: reader, act: async ({ page }) => { await button(page, 'Text').click(); await page.locator('.reader-prose p').first().waitFor(); } },
  { id: 'text-inline-notes', area: 'Reading', title: 'Text mode, notes in the article', path: reader, act: async ({ page }) => { await button(page, 'Text').click(); await page.locator('main aside').last().waitFor(); await page.locator('main #last-paragraph, main .reader-prose p').last().evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { id: 'text-large-text', area: 'Reading', title: 'Text mode, text at 200%', path: reader, scenario: { largeText: true }, views: ['phone-light'], act: async ({ page }) => { await button(page, 'Text').click(); await page.locator('.reader-prose p').first().waitFor(); } },
  { id: 'text-selection', area: 'Reading', title: 'Text mode, passage selected', path: reader, act: selectText, popup: 'selection pill' },
  { id: 'address-edit', area: 'Reading', title: 'Address being edited', path: reader, act: ({ page }) => button(page, /reader-fixtures/).click() },
  { id: 'no-js-cue', area: 'Reading', title: 'No JS explanation open', path: reader, act: ({ page }) => button(page, /^No JS/).click(), popup: 'popover' },
  { id: 'notes-closed', area: 'Reading', title: 'Notes panel closed', path: reader, views: ['desktop-light', 'desktop-dark'], act: ({ page }) => page.locator('header').getByRole('button', { name: 'Close notes' }).click() },
  { id: 'video', area: 'Reading', title: 'YouTube page', path: '/https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
  { id: 'reading-no-script', area: 'Reading', title: 'Reader page, JavaScript off', path: reader, scenario: { noScript: true } },

  { id: 'loading', area: 'Reading problems', title: 'Opening a page', path: reader, scenario: { archive: 'slow' }, act: ({ page }) => page.getByText('Opening page').waitFor() },
  { id: 'busy', area: 'Reading problems', title: 'Service busy, waiting', path: reader, scenario: { archive: 'busy' }, act: ({ page }) => page.getByText('Waiting to retry').waitFor() },
  { id: 'failed', area: 'Reading problems', title: 'Page failed, retry offered', path: reader, scenario: { archive: 503 }, act: ({ page }) => page.locator('main').getByRole('alert').waitFor() },
  { id: 'not-found', area: 'Reading problems', title: 'Page not found', path: reader, scenario: { archive: 404 }, act: ({ page }) => page.locator('main').getByRole('alert').waitFor() },
  { id: 'offline', area: 'Reading problems', title: 'Offline', path: reader, scenario: { offline: true }, act: ({ page }) => page.locator('main').getByRole('alert').waitFor() },
  { id: 'needs-script', area: 'Reading problems', title: 'Page that needs JavaScript', path: reader, scenario: { archive: 'bare', notes: 'empty' }, act: ({ page }) => page.getByText('may require JavaScript').waitFor() },

  { id: 'notes-full', area: 'Notes tab', title: 'Notes, full', path: reader, act: tab('Notes', 'Leave room for the next person') },
  { id: 'notes-saved', area: 'Notes tab', title: 'Notes, savers open', path: reader, act: async shot => { await tab('Notes', 'Highlights')(shot); await shot.page.getByText(/Saved by/).click(); await shot.page.getByText('Partial lookup via Margin').click(); await shot.page.getByText('Discovery may be incomplete').scrollIntoViewIfNeeded(); } },
  { id: 'notes-large-text', area: 'Notes tab', title: 'Notes, text at 200%', path: reader, scenario: { largeText: true }, views: ['phone-light'], act: tab('Notes', 'Leave room for the next person') },
  { id: 'notes-empty', area: 'Notes tab', title: 'Notes, empty', path: reader, scenario: { notes: 'empty' }, act: tab('Notes', 'No notes found') },
  { id: 'notes-loading', area: 'Notes tab', title: 'Notes, loading', path: reader, scenario: { notes: 'slow' }, act: tab('Notes', 'Loading notes') },
  { id: 'notes-failed', area: 'Notes tab', title: 'Notes, failed', path: reader, scenario: { notes: 'fail' }, act: tab('Notes', 'couldn’t be loaded') },

  { id: 'bluesky-full', area: 'Bluesky tab', title: 'Bluesky, full', path: reader, act: tab('Bluesky', 'Leave room for another reader') },
  { id: 'bluesky-embeds', area: 'Bluesky tab', title: 'Bluesky, embeds and end of list', path: reader, act: async shot => { await tab('Bluesky', 'Leave room for another reader')(shot); await button(shot.page, /^Add (a|your) comment$/).scrollIntoViewIfNeeded(); } },
  { id: 'bluesky-thread', area: 'Bluesky tab', title: 'Bluesky, replies open', path: reader, act: async shot => { await tab('Bluesky', 'Leave room for another reader')(shot); await button(shot.page, 'Load replies').click(); await shot.page.getByText('Ours lasted two days').waitFor(); } },
  { id: 'bluesky-thread-loading', area: 'Bluesky tab', title: 'Bluesky, replies loading', path: reader, scenario: { thread: 'slow' }, act: async shot => { await tab('Bluesky', 'Leave room for another reader')(shot); await button(shot.page, 'Load replies').click(); await shot.page.getByText('Loading replies').waitFor(); } },
  { id: 'bluesky-thread-failed', area: 'Bluesky tab', title: 'Bluesky, replies failed', path: reader, scenario: { thread: 'fail' }, act: async shot => { await tab('Bluesky', 'Leave room for another reader')(shot); await button(shot.page, 'Load replies').click(); await shot.page.getByText('Replies could not').waitFor({ timeout: 15_000 }); } },
  { id: 'bluesky-empty', area: 'Bluesky tab', title: 'Bluesky, empty', path: reader, scenario: { bluesky: 'empty' }, act: tab('Bluesky', 'No Bluesky posts yet') },
  { id: 'bluesky-manual', area: 'Bluesky tab', title: 'Bluesky, automatic search off', path: reader, scenario: { storage: { autoFetchEnabled: false } }, act: tab('Bluesky', 'Manual lookup') },
  { id: 'bluesky-loading', area: 'Bluesky tab', title: 'Bluesky, loading', path: reader, scenario: { bluesky: 'slow' }, act: async shot => { await openTab(shot, 'Bluesky'); await shot.page.getByRole('status', { name: 'Loading' }).waitFor(); } },
  { id: 'bluesky-failed', area: 'Bluesky tab', title: 'Bluesky, failed', path: reader, scenario: { bluesky: 'fail' }, act: tab('Bluesky', 'couldn’t be loaded') },
  { id: 'bluesky-login', area: 'Bluesky tab', title: 'Bluesky, sign-in needed', path: reader, scenario: { bluesky: 'login' }, act: tab('Bluesky', 'sometimes requires login') },

  { id: 'arena-full', area: 'Are.na tab', title: 'Are.na, full', path: reader, act: tab('Are.na', 'Shared reading') },
  { id: 'arena-empty', area: 'Are.na tab', title: 'Are.na, empty', path: reader, scenario: { arena: 'empty' }, act: tab('Are.na', 'No matching saves') },
  { id: 'arena-loading', area: 'Are.na tab', title: 'Are.na, loading', path: reader, scenario: { arena: 'slow' }, act: async shot => { await openTab(shot, 'Are.na'); await shot.page.getByRole('status', { name: 'Loading' }).waitFor(); } },
  { id: 'arena-failed', area: 'Are.na tab', title: 'Are.na, failed', path: reader, scenario: { arena: 'fail' }, act: tab('Are.na', 'Couldn’t load') },

  { id: 'composer', area: 'Writing', title: 'Comment, signed out', path: reader, act: shot => compose(shot), popup: 'modal' },
  { id: 'composer-large-text', area: 'Writing', title: 'Comment, text at 200%', path: reader, scenario: { largeText: true }, views: ['phone-light'], act: shot => compose(shot), popup: 'modal' },
  { id: 'composer-signed-out-post', area: 'Writing', title: 'Comment, Post pressed while signed out', path: reader, act: async shot => { await compose(shot); await button(shot.page, 'Post').click(); await shot.page.getByText(/^Not (logged|signed) in$/).waitFor(); }, popup: 'modal' },
  { id: 'composer-quote', area: 'Writing', title: 'Quote, long passage expanded', path: reader, scenario: { signedIn: true }, act: async shot => { await selectText(shot); await button(shot.page, 'Quote selection').click(); await button(shot.page, 'Show full quote').click(); }, popup: 'modal' },
  { id: 'composer-over-limit', area: 'Writing', title: 'Comment, too long', path: reader, scenario: { signedIn: true }, act: async shot => { await compose(shot); await shot.page.locator('#quote-reply-textarea').fill(longComment); }, popup: 'modal' },
  { id: 'composer-posting', area: 'Writing', title: 'Comment, sending', path: reader, scenario: { signedIn: 'posting' }, act: async shot => { await compose(shot); await button(shot.page, 'Post').click(); await shot.page.getByLabel('Posting…').waitFor(); }, popup: 'modal' },
  { id: 'composer-failed', area: 'Writing', title: 'Comment, not sent', path: reader, scenario: { signedIn: 'failing' }, act: async shot => { await compose(shot); await button(shot.page, 'Post').click(); await shot.page.getByText('couldn’t be sent').waitFor(); }, popup: 'modal' },
  { id: 'reply', area: 'Writing', title: 'Reply being written', path: reader, scenario: { signedIn: true }, act: async shot => { await openTab(shot, 'Bluesky'); await button(shot.page, 'Reply').first().click(); await shot.page.getByLabel('Your reply').fill('Ours is still blank.'); } },
  { id: 'reply-failed', area: 'Writing', title: 'Reply not sent', path: reader, scenario: { signedIn: 'failing' }, act: async shot => { await openTab(shot, 'Bluesky'); await button(shot.page, 'Reply').first().click(); await shot.page.getByLabel('Your reply').fill('Ours is still blank.'); await shot.page.getByLabel('Your reply').press('Meta+Enter'); await shot.page.getByText('couldn’t be sent').waitFor(); } },

  { id: 'account-menu', area: 'Account', title: 'Account menu', path: reader, scenario: { signedIn: true }, act: ({ page }) => button(page, 'Account menu').click(), popup: 'menu' },
  { id: 'sign-in-failed', area: 'Account', title: 'Sign-in could not start', path: reader, scenario: {}, views: ['desktop-light'], act: async ({ page }) => { const alert = page.waitForEvent('dialog'); await button(page, 'Sign in with Bluesky').click(); await alert; }, popup: 'system alert' },
  { id: 'profile', area: 'Account', title: 'Profile', path: '/profile/mira.example', act: ({ page }) => page.getByText('Annotations in recent activity').waitFor() },
  { id: 'profile-loading', area: 'Account', title: 'Profile, loading', path: '/profile/mira.example', scenario: { profile: 'slow' }, act: ({ page }) => page.getByText('Loading profile').waitFor() },
  { id: 'profile-failed', area: 'Account', title: 'Profile, failed', path: '/profile/mira.example', scenario: { profile: 'fail' }, act: ({ page }) => page.getByRole('alert').waitFor({ timeout: 20_000 }) },
  { id: 'profile-private', area: 'Account', title: 'Profile, sign-in needed', path: '/profile/mira.example', scenario: { profile: 'private' }, act: ({ page }) => page.getByText('Sign in to Bluesky').waitFor({ timeout: 20_000 }) },

  panel('welcome-1', 'First run, step 1', {}, ({ page }) => page.getByText('hi there').waitFor(), {}, 'modal'),
  panel('welcome-2', 'First run, step 2', {}, async ({ page }) => { await button(page, /^Next/).click(); await page.getByText('What\'s New').waitFor(); }, {}, 'modal'),
  panel('welcome-3', 'First run, step 3', {}, async ({ page }) => { await button(page, 'Go to step 3').click(); }, {}, 'modal'),
  panel('welcome-4', 'First run, step 4', {}, async ({ page }) => { await button(page, 'Go to step 4').click(); }, {}, 'modal'),
  panel('not-allowed', 'Site not allowed yet', { stored: seen }, ({ page }) => page.getByText('Enable auto-search for').waitFor()),
  panel('full', 'Posts', { stored: allowed }, ({ page }) => page.getByText('Leave room for another reader').waitFor()),
  panel('embeds', 'Posts, end of list', { stored: allowed }, ({ page }) => button(page, /^Add (a|your) comment$/).scrollIntoViewIfNeeded()),
  panel('thread', 'Replies open', { stored: allowed }, async ({ page }) => { await button(page, 'Load replies').click(); await page.getByText('Ours lasted two days').waitFor(); }),
  panel('empty', 'No posts', { stored: allowed }, ({ page }) => page.getByText('No Bluesky posts yet').waitFor(), { bluesky: 'empty' }),
  panel('loading', 'Loading', { stored: allowed }, ({ page }) => page.getByRole('status', { name: 'Loading' }).waitFor(), { bluesky: 'slow' }),
  panel('failed', 'Failed', { stored: allowed }, ({ page }) => page.getByRole('alert').waitFor(), { bluesky: 'fail' }),
  panel('blocked', 'Site blocked', { stored: { ...seen, domainSettings: { 'reader-fixtures.example': 'b' } } }, ({ page }) => page.getByText('Site blocked').waitFor()),
  panel('manual', 'Automatic search off', { stored: { ...allowed, autoFetchEnabled: false } }, ({ page }) => page.getByText('Manual lookup').waitFor()),
  panel('not-a-page', 'Browser page', { url: 'chrome://extensions/', stored: seen }, ({ page }) => page.getByText('Open a web page').waitFor()),
  panel('settings', 'Settings', { stored: allowed }, ({ page }) => settings(page), {}, 'menu'),
  panel('settings-default', 'Settings, site not set', { stored: seen }, ({ page }) => settings(page), {}, 'menu'),
  panel('sites', 'Site settings', { stored: allowed }, async ({ page }) => { await settings(page); await button(page, 'Manage all site settings').click(); }, {}, 'modal'),
  panel('sites-empty', 'Site settings, empty', { stored: seen }, async ({ page }) => { await settings(page); await button(page, 'Manage all site settings').click(); }, {}, 'modal'),
  panel('signed-in-settings', 'Settings, signed in', { stored: allowed }, async ({ page }) => { await settings(page); await button(page, 'Account menu').click(); }, { signedIn: true }, 'menu'),
  panel('composer', 'Quote from the page', { stored: allowed, selection: fixture.paragraphs[0] }, ({ page }) => page.getByRole('dialog', { name: 'Quote this page' }).waitFor(), {}, 'modal'),
  panel('reply', 'Reply', { stored: allowed }, async ({ page }) => { await button(page, 'Reply').first().click(); await page.getByLabel('Your reply').fill('Ours is still blank.'); }, { signedIn: true }),
  { id: 'ext-selection', area: 'Extension', title: 'Selection popup on a web page', load: 'selection', popup: 'selection popup', views: ['phone-light', 'phone-dark'] },
];

/** Controls and styles the app draws itself; the article's own look is left out. */
const measure = (page: Page) => page.evaluate(() => {
  const styles: Record<string, Record<string, number>> = { text: {}, colour: {}, radius: {}, fill: {}, border: {}, shadow: {} };
  const add = (kind: string, value: string) => { styles[kind][value] = (styles[kind][value] ?? 0) + 1; };
  const controls: { role: string; name: string; x: number; y: number; width: number; height: number }[] = [];
  const texts: { text: string; size: number; ratio: number }[] = [];
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (value: string) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = value; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
  const over = (top: number[], under: number[]) => { const a = top[3] / 255; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(255); };
  const background = (el: Element | null): number[] => { if (!el) return [255, 255, 255, 255]; const own = rgba(getComputedStyle(el).backgroundColor); return own[3] === 255 ? own : over(own, background(el.parentElement)); };
  const luminance = (c: number[]) => { const [r, g, b] = c.map(v => { const s = v / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const modal = document.querySelector('dialog:modal');
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    if (el.closest('.reader-prose') || (modal && !modal.contains(el))) continue;
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!box.width || !box.height || style.visibility === 'hidden' || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) continue;
    if (box.width > 2 && [...el.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) {
      const family = style.fontFamily.split(',')[0].replaceAll('"', '');
      add('text', `${style.fontSize} ${style.fontWeight} ${family} ${style.lineHeight}${style.textTransform === 'none' ? '' : ' ' + style.textTransform}${style.fontStyle === 'normal' ? '' : ' ' + style.fontStyle}`);
      add('colour', style.color);
      const under = background(el);
      const [a, b] = [luminance(over(rgba(style.color), under)), luminance(under)];
      let opacity = 1;
      for (let at: HTMLElement | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
      texts.push({ text: el.textContent!.trim().slice(0, 60), size: parseFloat(style.fontSize), ratio: opacity < 1 ? 0 : Math.round((Math.max(a, b) + .05) / (Math.min(a, b) + .05) * 100) / 100 });
    }
    const drawn = !/^rgba\(0, 0, 0, 0\)$/.test(style.backgroundColor) || parseFloat(style.borderTopWidth) > 0;
    if (style.borderTopLeftRadius !== '0px' && drawn) add('radius', style.borderTopLeftRadius);
    if (!/, 0\)$/.test(style.backgroundColor)) add('fill', style.backgroundColor);
    if (parseFloat(style.borderTopWidth) || parseFloat(style.borderBottomWidth)) add('border', style.borderBottomWidth !== '0px' ? style.borderBottomColor : style.borderTopColor);
    if (style.boxShadow !== 'none' && /[1-9]px/.test(style.boxShadow)) add('shadow', style.boxShadow);
    if (el.matches('a[href], button, input, textarea, summary, [role=tab], [role=separator]') && !el.closest('[inert]')) controls.push({
      role: el.getAttribute('role') ?? el.tagName.toLowerCase(), name: (el.getAttribute('aria-label') || el.title || el.innerText || (el as HTMLInputElement).placeholder || '').trim().slice(0, 80),
      x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
  }
  return { styles, controls, texts, overflow: document.documentElement.scrollWidth > innerWidth };
});

const browser = await chromium.launch({ channel: 'chrome', headless: true });
interface Result { id: string; area: string; title: string; view: string; popup?: string; dialog?: string; failed?: string; controls?: number; measured?: Awaited<ReturnType<typeof measure>> }
const results: Result[] = [];

async function shoot(state: State, view: View) {
  const scenario = state.scenario ?? {};
  const size = state.load ? { width: 380, height: 800 } : { width: view.width, height: view.height };
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: view.phone ? 2 : 1, colorScheme: view.dark ? 'dark' : 'light', reducedMotion: 'reduce',
    serviceWorkers: 'block', javaScriptEnabled: !scenario.noScript, hasTouch: view.phone && !state.load });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const result: Result = { id: state.id, area: state.area, title: state.title, view: view.id, popup: state.popup };
  const file = `${out}/${state.id}--${view.id}`;
  page.on('dialog', dialog => { result.dialog = dialog.message(); void dialog.dismiss(); });
  try {
    if (scenario.storage) await context.addInitScript(entries => { for (const [key, value] of Object.entries(entries)) localStorage.setItem(`site-annotations-${key}`, JSON.stringify(value)); }, scenario.storage);
    if (scenario.largeText) await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '32px'; }));
    await context.route('**/*', route => answer(route, scenario).catch(() => {}));
    if (state.load === 'panel') await openExtension(context, page, scenario.extension!);
    else if (state.load === 'selection') await openSelectionPopup(page);
    else await page.goto(`${origin}${state.path}`, { waitUntil: scenario.noScript ? 'load' : 'domcontentloaded' });
    if (scenario.signedIn) { await page.locator('#app button').first().waitFor(); await pretendSignedIn(page, scenario.signedIn); }
    await state.act?.({ page, view });
    await page.waitForTimeout(scenario.noScript ? 300 : 900);
    await page.screenshot({ path: `${file}.png` });
    if (!scenario.noScript) {
      result.measured = await measure(page);
      result.controls = result.measured.controls.length;
      await writeFile(`${file}.json`, JSON.stringify(result.measured.controls, null, 1));
    }
  } catch (error) {
    result.failed = String(error).split('\n')[0];
    await page.screenshot({ path: `${file}--failed.png` }).catch(() => {});
  } finally { await context.close(); }
  results.push(result);
}

try {
  const queue = states.filter(state => !only || only.includes(state.id))
    .flatMap(state => views.filter(view => (!state.views || state.views.includes(view.id)) && (!onlyViews || onlyViews.includes(view.id))).map(view => ({ state, view })));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await shoot(next.state, next.view); }));
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
await writeFile(`${out}/screens.json`, JSON.stringify(results.sort((a, b) => a.id.localeCompare(b.id) || a.view.localeCompare(b.view)), null, 1));
const failed = results.filter(result => result.failed);
for (const result of failed) console.error(`MISSED ${result.id} ${result.view}: ${result.failed}`);
console.info(`${results.length - failed.length} images of ${new Set(results.map(result => result.id)).size} states in ${out}`);
if (failed.length) process.exitCode = 1;
