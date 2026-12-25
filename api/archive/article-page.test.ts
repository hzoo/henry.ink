import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { chromium } from 'playwright';
import { articlePage, articlePageHeaders } from '@/api/archive/article-page';
import { capturePage } from '@/api/archive/browser-capture';
import { createArchiveService } from '@/api/archive/processor';
import { readArticlePage } from '@/henry-ink/reader/first-look';
import { failurePage } from '@/src/lib/first-look';

const url = 'https://fixture.example/essay';
const archiveOf = (source: string, type = 'text/html') => createArchiveService(page => capturePage(page, async address => ({
  url: address, status: 200, headers: new Headers({ 'content-type': type }), body: Buffer.from(source),
})), { assetOrigin: 'https://api.example' })(url);
const parse = (html: string) => new JSDOM(html).window.document;

test('the app reads back the same article the page was made from', async () => {
  const archive = await archiveOf('<!doctype html><html lang="fr" class="a&quot;b"><head><title>Un &lt;essai&gt; "cité" & plus</title><style>p{color:red}</style></head><body id="top" class="paper"><p>Bonjour &amp; bienvenue &lt;b&gt;</p><a href="#top">Haut</a></body></html>');
  const read = readArticlePage(parse(articlePage(archive)), url);
  expect(read).toMatchObject({ url, title: archive.title, resolvedUrl: archive.resolvedUrl, css: archive.css, textContent: archive.textContent });
  expect(read).toMatchObject({ htmlAttrs: { lang: 'fr', class: 'a"b' }, bodyAttrs: { id: 'top', class: 'paper' } });
  const body = (html: string) => parse(html).body.outerHTML;
  expect(body((read as { html: string }).html)).toBe(body(archive.html));
});

test('a cut-off page, another page or a refusal is never taken for the article', async () => {
  const page = articlePage(await archiveOf('<!doctype html><p>One</p><p>Two</p>'));
  expect(readArticlePage(parse(page.slice(0, -40)), url)).toBeUndefined();
  expect(readArticlePage(parse(page), 'https://fixture.example/other')).toBeUndefined();
  const refused = readArticlePage(parse(failurePage(429, url, '7')), url) as Response;
  expect([refused.status, refused.headers.get('Retry-After')]).toEqual([429, '7']);
});

test('in-page links stay in the frame and all others leave it', async () => {
  const doc = parse(articlePage(await archiveOf('<!doctype html><a id="in" href="#x">In</a><a id="out" href="/next">Out</a>')));
  expect(doc.querySelector<HTMLAnchorElement>('#in')!.target).toBe('_self');
  expect(doc.querySelector<HTMLAnchorElement>('#out')!.target).toBe('');
  expect(doc.querySelector('base')!.target).toBe('_top');
});

const run = 'window.top.__ran=(window.top.__ran||0)+1';
const attacks = [
  `<html class="<head></head><script>${run}</script>"><body><p>x`,
  `<html class='"><script>${run}</script>'><body class='"><img src=x onerror="${run}">'><p>x`,
  `<title></title><script>${run}</script></title><p>x`,
  `<title>&lt;/title&gt;&lt;script&gt;${run}&lt;/script&gt;</title><p>x`,
  `<style>p{content:"</style><script>${run}</script>"}</style><p>x`,
  `<style>p{content:"\\3c/style>\\3cscript>${run}\\3c/script>"}</style><p>x`,
  `<style>/*</STYLE ><img src=x onerror=${run}>*/</style><p>x`,
  `<p>x</p><!--><img src=x onerror=${run}>-->`,
  `<p>x</p><!--henry-article-end--><script>${run}</script>`,
  `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=${run}&gt;">`,
  `<form><math><mtext></form><form><mglyph><style></math><img src onerror=${run}>`,
  `<svg></p><style><a id="</style><img src=1 onerror=${run}>">`,
  `<svg><desc><noscript><img title="</noscript><img src onerror=${run}>"></noscript></desc></svg>`,
  `<noscript><p title="</noscript><img src=x onerror=${run}>"></noscript>`,
  `<svg><foreignObject><iframe srcdoc="<script>${run}</script>"></iframe></foreignObject></svg>`,
  `<svg onload="${run}"><animate onbegin="${run}" attributeName=x dur=1s><set onbegin="${run}"></svg>`,
  `<svg><a xlink:href="javascript:${run}"><text y=20>go</text></a></svg>`,
  `<a id="go" href="javascript:${run}">go</a><a href="java&#10;script:${run}">go</a><a href=" data:text/html,<script>${run}</script>">go</a>`,
  `<template><img src=x onerror=${run}></template><xmp><img title="</xmp><img src=x onerror=${run}>"></xmp>`,
  `<textarea><img title="</textarea><img src=x onerror=${run}>"></textarea>`,
  `<plaintext><img src=x onerror=${run}>`,
  `<x-card is="x" onclick=${run} onmouseover=${run} onfocus=${run} autofocus tabindex=1>x</x-card>`,
  `<meta http-equiv="refresh" content="0;url=javascript:${run}"><base href="https://evil.example/"><p>x`,
  `<object data="javascript:${run}"></object><embed src="javascript:${run}"><iframe src="javascript:${run}"></iframe>`,
  `<details open ontoggle=${run}><summary>x</summary></details><video><source onerror=${run}></video><audio src=x onerror=${run}></audio>`,
  `<div style="background:url('x&quot;></style><script>${run}</script>')">x</div>`,
  `\u0000<scr\u0000ipt>${run}</scr\u0000ipt><img/src=x/onerror=${run}><img src="x\` \`onerror=${run}">`,
  `<select><style></select><img src=x onerror=${run}></style></select><table><caption><svg><title><style></title><img src=x onerror=${run}>`,
];

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg"><font color="x">${body}</font></svg>`;
const xmlAttacks = [
  ...['URL', 'readyState', 'body', 'head', 'title', 'lastChild'].map(name => svg(`<image name="${name}"/>`)),
  svg(`<title><g style='--x:"\\3c/title>\\3cimg src=x onerror=${run.replace(/[|&]/g, '')}>"'/></title>`),
  `<textarea><p style='--x:"\\3c/textarea>\\3cimg src=x onerror=window.top.__ran=1>"'/></textarea>`,
  svg('<style><![CDATA[</style><img src=x onerror=window.top.__ran=1>]]></style>'),
];

test.skipIf(!process.env.ARCHIVE_BROWSER_TESTS)('cleaning alone stops every attack, with the frame’s own protections removed', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    let html = '';
    await context.route('**/*', route => route.request().resourceType() === 'document' && route.request().url().startsWith('https://reader.example/')
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : route.abort());
    const page = await context.newPage();
    const ran = async () => {
      await page.goto('https://reader.example/page');
      await page.evaluate(() => {
        for (const link of document.querySelectorAll('a')) link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        for (const element of document.querySelectorAll('*')) for (const type of ['mouseover', 'focus', 'click']) element.dispatchEvent(new Event(type));
      }).catch(() => {});
      await page.waitForTimeout(40);
      return page.evaluate(() => (window as unknown as { __ran?: number }).__ran ?? 0);
    };
    html = `<!doctype html><img src=x onerror="${run}">`;
    expect(await ran()).toBeGreaterThan(0);
    const sources = [
      ...attacks.map(attack => [attack, archiveOf(`<!doctype html>${attack}`)] as const),
      ...xmlAttacks.map(attack => [attack, archiveOf(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${attack}<p>x</p></body></html>`, 'application/xhtml+xml')] as const),
    ];
    for (const [attack, archive] of sources) {
      html = articlePage(await archive);
      expect([attack, await ran()]).toEqual([attack, 0]);
      expect([attack, await page.evaluate(() => [document.URL, document.readyState, document.body, document.head, document.title, document.lastChild].map(value => Object.prototype.toString.call(value)))])
        .toEqual([attack, ['[object String]', '[object String]', '[object HTMLBodyElement]', '[object HTMLHeadElement]', '[object String]', '[object Comment]']]);
      const left = await page.evaluate(() => ({
        active: document.querySelectorAll('script,iframe,object,embed,form,link,meta[http-equiv]').length,
        handlers: [...document.querySelectorAll('*')].flatMap(element => element.getAttributeNames()).filter(name => name.startsWith('on')),
        bases: [...document.querySelectorAll('base')].map(base => base.outerHTML),
      }));
      expect([attack, left]).toEqual([attack, { active: 0, handlers: [], bases: ['<base target="_top">'] }]);
    }
  } finally { await browser.close(); }
}, 20_000);

test('the page forbids scripts and stays sandboxed wherever it is opened', () => {
  const policy = articlePageHeaders('https://api.example')['Content-Security-Policy'];
  for (const rule of ["default-src 'none'", "script-src 'none'", "frame-ancestors 'self'", 'sandbox allow-same-origin']) expect(policy).toContain(rule);
  expect(policy).not.toContain('allow-scripts');
});
