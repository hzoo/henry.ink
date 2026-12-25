import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { usedCss } from '@/api/archive/used-css';

const page = (body: string, root = '') => new JSDOM(`<!doctype html><html${root}><body>${body}</body></html>`).window.document;
const kept = (css: string, body: string, root?: string) => usedCss(css, page(body, root)).replace(/\s+/g, ' ');

test('keeps every rule a page or its reader can still bring into effect', () => {
  const body = '<details data-kind="x"><summary class="Lead md:big">A</summary></details><svg><linearGradient id="Fade"/></svg><p>B</p>';
  for (const selector of ['.lead', '.LEAD', '.md\\:big', '#fade', 'lineargradient', 'p:hover', 'p::before', 'details[open]', 'p[hidden]', '[data-kind=y]',
    'p:not(.absent)', ':is(.absent, p)', 'p:has(.absent)', ':root', '*', '.absent, p', '.night p', 'html body > p', 'p + .lead']) {
    expect([selector, kept(`${selector} { color: red }`, body, ' class="night"').includes('red')]).toEqual([selector, true]);
  }
});

test('drops rules that need a name the page does not have', () => {
  for (const selector of ['.absent', '#absent', 'table', 'p.absent', '.absent p', 'p > .absent:hover', '[data-absent]', ':is(.absent, #gone)', ':where(.dark, .dark *) p', '.a, .b']) {
    expect([selector, kept(`${selector} { color: red } p { color: blue }`, '<p>A</p>')]).toEqual([selector, 'p { color: #00f; } ']);
  }
});

test('leaves layer order, nesting, fonts, keyframes and variables alone', () => {
  const css = usedCss(`@layer reset { .absent { color: red } } @layer theme { p { color: green } } @layer reset { p { color: blue } }
    .gone { & p { color: red } } @font-face { font-family: F; src: url(f.woff2) } @keyframes k { to { opacity: 0 } } :root { --x: 1px }
    @media (width < 600px) { .absent { color: red } p { margin: 0 } } @supports (display: grid) { p { display: grid } }`, page('<p>A</p>'));
  expect(css.indexOf('@layer reset')).toBeGreaterThanOrEqual(0);
  expect(css.indexOf('@layer reset')).toBeLessThan(css.indexOf('@layer theme'));
  for (const part of ['.gone', '@font-face', '@keyframes k', '--x: 1px', 'margin: 0', 'display: grid']) expect(css).toContain(part);
  expect(css.match(/\.absent/g)).toBeNull();
});

test('keeps modern colors, image sets and non-ASCII text as written', () => {
  const css = usedCss('p { color: light-dark(#111, #eee); background: image-set("a.png" 1x, "b.png" 2x) } p::after { content: "© 2026" }', page('<p>A</p>'));
  for (const part of ['light-dark(', 'image-set(', '© 2026']) expect(css).toContain(part);
  expect(css).not.toContain('--lightningcss');
});
