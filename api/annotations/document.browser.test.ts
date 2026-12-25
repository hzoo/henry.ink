import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { chromium } from 'playwright';
import { createReaderDocument } from '@/henry-ink/reader/document';

test.skipIf(!process.env.ARCHIVE_BROWSER_TESTS)('sandboxed reader blobs retain legacy line boxes, media queries and script isolation', async () => {
  const host = new JSDOM('');
  const html = createReaderDocument({
    html: '<stamp-thwack>Hidden metadata</stamp-thwack><table><tr><td><p><font face="Verdana" size="2">One<br>Two</font></p></td></tr></table>',
    css: '@media (width <= 1000px) { stamp-thwack { display:none } }',
    assetOrigin: 'https://api.example', documentMode: 'limited-quirks',
  }, host.window.document).replace('</body>', '<script>parent.__sourceExecuted=true</script></body>');
  host.window.close();
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Reader host</title>' }));
    await page.goto('https://reader.example/');
    const result = await page.evaluate(async content => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.style.width = '800px';
      const url = URL.createObjectURL(new Blob([content], { type: 'text/html' }));
      const loaded = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }));
      frame.src = url;
      document.body.appendChild(frame);
      await loaded;
      const doc = frame.contentDocument!;
      const result = {
        height: doc.querySelector('p')!.getBoundingClientRect().height,
        hidden: doc.defaultView!.getComputedStyle(doc.querySelector('stamp-thwack')!).display,
        executed: '__sourceExecuted' in window,
        publicId: doc.doctype?.publicId,
      };
      frame.remove();
      URL.revokeObjectURL(url);
      return result;
    }, html);
    expect(result.height).toBe(32);
    expect(result.hidden).toBe('none');
    expect(result.executed).toBe(false);
    expect(result.publicId).toContain('XHTML 1.0 Transitional');
  } finally { await browser.close(); }
}, 20_000);

test.skipIf(!process.env.ARCHIVE_BROWSER_TESTS)('the article policy alone stops its scripts, as it must in Safari where the frame allows them', async () => {
  const run = 'window.top.__ran=(window.top.__ran||0)+1';
  const attacks = `<script>${run}</script><script src="/x.js"></script><img src=x onerror="${run}"><svg onload="${run}"></svg>`
    + `<a id="go" href="javascript:${run}">x</a><iframe srcdoc="<script>${run}</script>"></iframe><details open ontoggle="${run}"></details>`;
  const host = new JSDOM('');
  const guarded = createReaderDocument({ html: '<p>Article</p>', css: '', assetOrigin: 'https://api.example' }, host.window.document)
    .replace('</body>', () => `${attacks}</body>`);
  host.window.close();
  const unguarded = guarded.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '');
  expect(unguarded).not.toBe(guarded);
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      return path === '/x.js' ? route.fulfill({ contentType: 'text/javascript', body: run })
        : route.fulfill({ contentType: 'text/html', body: path === '/guarded' ? guarded : path === '/unguarded' ? unguarded : '<!doctype html><title>Host</title>' });
    });
    await page.goto('https://reader.example/');
    const ran = (path: string) => page.evaluate(async src => {
      const top = window as unknown as { __ran: number };
      top.__ran = 0;
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-same-origin allow-scripts');
      frame.src = src;
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      document.body.append(frame);
      await loaded;
      frame.contentDocument?.getElementById('go')?.click();
      await new Promise(resolve => setTimeout(resolve, 300));
      frame.remove();
      return top.__ran;
    }, path);
    expect(await ran('/unguarded')).toBeGreaterThan(4);
    expect(await ran('/guarded')).toBe(0);
  } finally { await browser.close(); }
}, 20_000);
