import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { extractReadableArticle, sanitizeReadableHtml } from '@/henry-ink/reader/readable';
import { createArchiveService } from '@/api/archive/processor';

async function extract(html: string, textContent = '', title?: string) {
  const host = new JSDOM('');
  try {
    return await extractReadableArticle({ html, textContent, title, resolvedUrl: 'https://source.test/posts/article' },
      'https://redirect.test/', host.window.document);
  } finally { host.window.close(); }
}

test('short notes retain semantic HTML, headings and links without original styling', async () => {
  const result = await extract('<article class="source"><h1>Note</h1><p style="color:red">First <em>paragraph</em>.</p><h2>More</h2><p><a href="../other">Second</a> paragraph.</p></article>');
  expect(result.html).toContain('<h1>Note</h1>');
  expect(result.html).toContain('<p>First <em>paragraph</em>.</p>');
  expect(result.html).toContain('<h2>More</h2>');
  expect(result.html).toContain('href="https://source.test/other"');
  expect(result.html).not.toMatch(/class=|style=/);
  expect(result.textContent).toBe('Note\nFirst paragraph.\nMore\nSecond paragraph.');
});

test('captured same-page links jump to prefixed footnotes', async () => {
  const url = 'https://source.test/posts/article';
  const service = createArchiveService(async () => ({
    fullHTMLContent: '<!doctype html><h1>Notes</h1><p><a href="article#note">Footnote</a><a href="other#note">Elsewhere</a></p><p id="note">The footnote.</p>',
    cssSources: [],
    pageData: { baseUrl: url, metadata: { title: 'Notes', url } },
  }));
  const archive = await service(url);
  const host = new JSDOM('');
  try {
    const result = await extractReadableArticle(archive, url, host.window.document);
    expect(result.html).toContain('href="#henry-text-note"');
    expect(result.html).toContain('id="henry-text-note"');
    expect(result.html).toContain('href="https://source.test/posts/other#note"');
  } finally { host.window.close(); }
});

test('Readability removes surrounding navigation but keeps article paragraphs and ending', async () => {
  const paragraphs = Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i}. ${'This is a detailed account of a small project, its people, and the things they learned. '.repeat(4)}</p>`).join('');
  const result = await extract(`<nav>Navigation noise</nav><article><h1>Small projects</h1>${paragraphs}<h2>Conclusion</h2><p>Final article paragraph must stay.</p></article><footer>Footer noise</footer>`);
  expect(result.html).not.toContain('Navigation noise');
  expect(result.html).not.toContain('Footer noise');
  expect(result.html).toContain('<h2>Conclusion</h2>');
  expect(result.textContent).toContain('Paragraph 0.');
  expect(result.textContent).toContain('Paragraph 7.');
  expect(result.textContent).toContain('Final article paragraph must stay.');
  expect(result.textContent).not.toContain('<p>');
});

test('legacy table/font pages and extraction-rejected content keep their ending', async () => {
  for (const body of [
    '<table bgcolor="red"><tr><td><font face="Verdana">A brief old page.<br>Ending article sentence.</font></td></tr></table>',
    `<div class="comment sidebar"><p>${'Legacy article prose, not actually a comment. '.repeat(30)}</p><p>Ending article sentence.</p></div>`,
  ]) {
    const result = await extract(body);
    expect(result.textContent).toContain('Ending article sentence.');
    expect(result.html).not.toMatch(/font|bgcolor|class=/);
  }
});

test('empty legacy HTML falls back to escaped captured plaintext, never markdown parsing', async () => {
  const result = await extract('', 'First **literal** paragraph.\n\n<script>not markup</script>', '<img onerror=evil()>');
  expect(result.html).toContain('<p>First **literal** paragraph.</p>');
  expect(result.html).toContain('&lt;script&gt;not markup&lt;/script&gt;');
  expect(result.html).not.toContain('<img');
  expect(result.textContent).toContain('<script>not markup</script>');
});

const hostileReadableHtml = `<script>window.__sourceExecuted=true</script>
  <style>body{display:none}</style><link rel="stylesheet" href="https://evil.test/style.css">
  <base href="https://evil.test/"><meta http-equiv="refresh" content="0;url=https://evil.test">
  <iframe srcdoc="<script>evil()</script>"></iframe><object data="https://evil.test"></object>
  <p id="location" class="fixed" style="position:fixed" data-channel-slug="spoof" onclick="evil()">Safe paragraph</p>
  <a href="javascript:evil()">Bad URL</a><img src="x" onerror="window.__sourceExecuted=true">
  <svg><a xlink:href="javascript:evil()">SVG</a><foreignObject><script>evil()</script></foreignObject></svg>
  <math><mtext><table><mglyph><style><!--</style><img title="--><img src=1 onerror=evil()>">
  <svg></p><style><a id="</style><img src=1 onerror=evil()>"></a></style></svg>
  <svg><p><style><g title="</style><img src=1 onerror=evil()>"></g></style></p></svg>
  <custom-source onclick="evil()">Passive text</custom-source>`;

test('scripts, CSS, active elements and mXSS stay inert through repeated HTML parsing', async () => {
  const result = await extract(hostileReadableHtml);
  const dom = new JSDOM('');
  try {
    let html = result.html;
    for (let round = 0; round < 3; round++) {
      dom.window.document.body.innerHTML = html;
      expect(dom.window.document.querySelector('script, style, link, base, meta, iframe, object, img[onerror], math, custom-source')).toBeNull();
      for (const element of dom.window.document.querySelectorAll('svg *')) {
        expect(['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'svg']).toContain(element.localName);
      }
      for (const element of dom.window.document.querySelectorAll('*')) {
        for (const attr of element.attributes) {
          expect(attr.name).not.toMatch(/^(on|style$|class$|data-)/);
          if (attr.name === 'id' || attr.name === 'name') expect(attr.value).toStartWith('henry-text-');
          expect(attr.value).not.toMatch(/^javascript:/i);
        }
      }
      expect(dom.window.document.body.textContent).toContain('Safe paragraph');
      html = sanitizeReadableHtml(dom.window.document.body.innerHTML, dom.window.document);
    }
  } finally { dom.window.close(); }
});

test('internal footnotes and legacy named anchors stay local, prefixed and idempotent', async () => {
  const result = await extract(`<article><p id="ref">Text<a href="#note%3A1">1</a></p>
    <p id="note:1">Footnote <a href="https://source.test/posts/article#ref">Back</a></p>
    <p><a name="legacy"></a>Legacy target <a href="#legacy">Jump</a></p>
    <p id="location"><a href="#location">Clobber-safe target</a></p>
    <a href="https://other.test/#ref">External</a><a href="#missing">Missing</a></article>`);
  const dom = new JSDOM(result.html);
  try {
    const doc = dom.window.document;
    expect(doc.getElementById('henry-text-note:1')?.textContent).toContain('Footnote');
    expect(doc.querySelector('a[name]')?.getAttribute('name')).toBe('henry-text-legacy');
    expect(doc.querySelector('a[href="#henry-text-note%3A1"]')).not.toBeNull();
    expect(doc.querySelector('a[href="#henry-text-ref"]')).not.toBeNull();
    expect(doc.querySelector('a[href="#henry-text-legacy"]')).not.toBeNull();
    expect(doc.querySelector('a[href="#henry-text-location"]')).not.toBeNull();
    expect(doc.querySelector('a[href="https://other.test/#ref"]')).not.toBeNull();
    expect(doc.querySelector('a[href="#missing"]')).toBeNull();
    expect(sanitizeReadableHtml(result.html, doc)).toBe(result.html);
  } finally { dom.window.close(); }
});

test('inline SVG illustrations keep static shapes and presentation attributes only', async () => {
  const body = Array.from({ length: 8 }, (_, i) => `<p>Paragraph ${i} has enough words to read like the body of a real article.</p>`).join('');
  const svg = `<svg viewBox="0 0 10 10" width="800" onload="alert(1)" style="color:red"><g transform="translate(1 1)">`
    + `<path d="M0 0L9 9" stroke="#c2255c" fill="var(--bg)" stroke-width="2"/><path d="M1 1" fill="url(#g)" stroke="var(--fg)"/>`
    + `<text x="1" y="5" font-size="3" fill="#123">.doc</text><use href="#x"/><foreignObject><p>inside</p></foreignObject>`
    + `<image href="https://tracker.test/x.png"/><a href="javascript:alert(1)"><circle r="1"/></a><animate attributeName="d"/>`
    + `<rect fill="u\\72l(https://beacon.test/x.svg#g)" stroke="u\\rl(https://beacon.test/y)" width="1" height="1"/>`
    + `<text fill="var(--fg)">a</text><text fill="var(--fg, #333)">b</text>`
    + `<path id="shape" d="M2 2" href="https://tracker.test/p" src="https://tracker.test/s" title="t" name="n" lang="en"/>`
    + `<script>alert(1)</script></g></svg><svg transform="scale(20)" height="99999"><rect width="1" height="1"/></svg>`;
  const result = await extract(`<article><h1>Files</h1>${body}<figure><img src="a.png" width="900">${svg}</figure>${body}</article>`);
  const figure = result.html.match(/<figure>[\s\S]*?<\/figure>/)![0];
  expect(figure).toContain('<svg viewBox="0 0 10 10" width="800"><g transform="translate(1 1)">');
  expect(figure).toContain('<path d="M0 0L9 9" stroke="#c2255c" fill="var(--ink-paper)" stroke-width="2">');
  expect(figure).toContain('<path d="M1 1" stroke="currentColor">');
  expect(figure).toContain('<text x="1" y="5" font-size="3" fill="#123">.doc</text>');
  expect(figure).toContain('<img src="https://source.test/posts/a.png">');
  expect(figure).toContain('<rect width="1" height="1">');
  expect(figure).toContain('<text fill="currentColor">a</text><text fill="#333">b</text>');
  expect(figure).toContain('<svg height="99999">');
  expect(figure).toContain('<path id="henry-text-shape" d="M2 2">');
  for (const absent of ['onload', 'style', 'url(', 'beacon', '\\', 'scale(20)', 'use', 'foreignObject', 'inside', 'image', 'tracker', 'javascript:', 'animate', 'script', 'alert']) {
    expect(figure).not.toContain(absent);
  }
});

test('extraction never points an image anywhere the server did not', async () => {
  const prose = Array.from({ length: 6 }, () => `<p>${'A detailed account of a small project and the people who built it. '.repeat(4)}</p>`).join('');
  const proxied = 'https://archive.test/api/image?url=photo';
  const tracker = 'https://third-party.test/pixel.jpg';
  const result = await extract(`<article><h1>Images</h1>${prose}<img class="lazy" alt="Proxied" src="${proxied}" title="${tracker}">`
    + `<figure><img alt="Untouched" title="${tracker}?second"></figure>${prose}</article>`);
  expect(result.html).not.toContain('src="https://third-party.test');
  expect(result.html).toContain(`src="${proxied.replace('&', '&amp;')}"`);
});
