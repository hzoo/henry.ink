import DOMPurify from 'dompurify';
import type { ArchiveResponse } from '@/api/archive/routes';
import { textAnchorId } from '@/henry-ink/reader/fragments';

export interface ReadableArticle {
  html: string;
  textContent: string;
  title?: string;
}

// Text mode lives in the app document, unlike the sandboxed Original iframe.
// Use a semantic allowlist: no source CSS, custom elements or forms, and from
// SVG only static shapes and their presentation attributes.
const tags = ['a', 'abbr', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br',
  'caption', 'cite', 'code', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em',
  'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i',
  'img', 'kbd', 'li', 'main', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp', 'section',
  'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'time', 'tr', 'u', 'ul', 'var', 'wbr'];

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const svgTags = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan'];
const NUMBERS = /^[\d\s.,+eE%-]+$/;
const KEYWORD = /^[a-z-]+$/i;
const PAINT = /^(?:[a-z]+|#[\da-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([\d\s.,%+/-]+\))$/i;
const svgAttributes: Record<string, RegExp> = {
  viewbox: NUMBERS, width: NUMBERS, height: NUMBERS, x: NUMBERS, y: NUMBERS, x1: NUMBERS, y1: NUMBERS,
  x2: NUMBERS, y2: NUMBERS, cx: NUMBERS, cy: NUMBERS, r: NUMBERS, rx: NUMBERS, ry: NUMBERS, dx: NUMBERS,
  dy: NUMBERS, points: NUMBERS, opacity: NUMBERS, 'fill-opacity': NUMBERS, 'stroke-opacity': NUMBERS,
  'stroke-width': NUMBERS, 'stroke-miterlimit': NUMBERS, 'stroke-dashoffset': NUMBERS,
  'stroke-dasharray': /^(?:none|[\d\s.,+eE%-]+)$/, 'font-size': /^[\d.]+(?:px|em|%)?$/, 'font-weight': /^(?:\d+|[a-z]+)$/i,
  d: /^[MmZzLlHhVvCcSsQqTtAa\d\s.,+eE-]+$/,
  transform: /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([\d\s.,+eE-]+\)\s*)+$/,
  fill: PAINT, stroke: PAINT, 'fill-rule': KEYWORD, 'stroke-linecap': KEYWORD, 'stroke-linejoin': KEYWORD,
  'font-style': KEYWORD, 'text-anchor': KEYWORD, 'dominant-baseline': KEYWORD,
  preserveaspectratio: /^[a-z]+(?:\s+[a-z]+)?$/i,
  'font-family': /^[\w\s,'"-]+$/,
};
const CSS_VARIABLE = /^var\(\s*--[\w-]+\s*(?:,\s*(.+?)\s*)?\)$/i;

// Source stylesheets never reach Text mode, so their custom properties are unset.
function resolvedPaint(element: Element, name: string, value: string): string | undefined {
  const variable = CSS_VARIABLE.exec(value);
  if (!variable) return PAINT.test(value) ? value : undefined;
  if (variable[1] && PAINT.test(variable[1])) return variable[1];
  return name === 'fill' && element.localName !== 'text' && element.localName !== 'tspan' ? 'var(--ink-paper)' : 'currentColor';
}

function purifierFor(ownerDocument: Document) {
  const purifier = DOMPurify(ownerDocument.defaultView!);
  purifier.addHook('uponSanitizeAttribute', (node, attribute) => {
    if (attribute.attrName === 'id' || attribute.attrName === 'name') {
      attribute.attrValue = textAnchorId(attribute.attrValue);
    }
    const pattern = Object.hasOwn(svgAttributes, attribute.attrName) ? svgAttributes[attribute.attrName] : undefined;
    if (!pattern) {
      if (node.namespaceURI === SVG_NAMESPACE && attribute.attrName !== 'id') attribute.keepAttr = false;
      return;
    }
    const value = attribute.attrValue.trim();
    const allowed = node.namespaceURI !== SVG_NAMESPACE ? undefined
      : attribute.attrName === 'fill' || attribute.attrName === 'stroke' ? resolvedPaint(node, attribute.attrName, value)
      : attribute.attrName === 'transform' && node.localName === 'svg' ? undefined
      : pattern.test(value) ? value : undefined;
    if (allowed === undefined) attribute.keepAttr = false;
    else attribute.attrValue = allowed;
  });
  return purifier;
}

function sanitizeReadableDocument(html: string, ownerDocument: Document = document): Document {
  const clean = purifierFor(ownerDocument).sanitize(html, {
    ALLOWED_TAGS: [...tags, ...svgTags],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'lang', 'dir', 'datetime', 'colspan',
      'rowspan', 'scope', 'start', 'reversed', 'value', 'id', 'name', ...Object.keys(svgAttributes)],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
  const doc = ownerDocument.implementation.createHTMLDocument('');
  doc.body.innerHTML = clean;
  for (const element of doc.body.querySelectorAll('svg *')) {
    if (element.namespaceURI !== SVG_NAMESPACE || !svgTags.includes(element.localName)) element.remove();
  }
  const targets = new Set<string>();
  for (const element of doc.body.querySelectorAll('[id], a[name]')) {
    for (const attr of ['id', 'name']) {
      const value = element.getAttribute(attr);
      if (value) targets.add(value);
    }
  }
  for (const link of doc.body.querySelectorAll('a[href^="#"]')) {
    const hash = link.getAttribute('href')!.slice(1);
    let target: string;
    try { target = textAnchorId(decodeURIComponent(hash)); }
    catch { target = textAnchorId(hash); }
    if (targets.has(target)) link.setAttribute('href', `#${encodeURIComponent(target)}`);
    else link.removeAttribute('href');
  }
  return doc;
}

export function sanitizeReadableHtml(html: string, ownerDocument: Document = document): string {
  return sanitizeReadableDocument(html, ownerDocument).body.innerHTML;
}

function plainText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const block of copy.querySelectorAll('p, div, section, article, h1, h2, h3, h4, h5, h6, li, tr, blockquote, pre, br')) {
    block.append('\n');
  }
  return (copy.textContent || '').replace(/[\t ]+/g, ' ').replace(/ *\n\s*/g, '\n').trim();
}

export async function extractReadableArticle(
  archive: ArchiveResponse, url: string, ownerDocument: Document = document,
): Promise<ReadableArticle> {
  const doc = ownerDocument.implementation.createHTMLDocument(archive.title || '');
  // Sanitize before parsing into our detached document, not just after extraction.
  doc.body.innerHTML = purifierFor(ownerDocument).sanitize(archive.html, {
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: ['script', 'style', 'link', 'base', 'meta', 'iframe', 'object', 'embed', 'form', 'template', 'noscript',
      'foreignObject', 'use', 'image', 'animate', 'animateTransform', 'animateMotion', 'set', 'feImage'],
    FORBID_ATTR: ['style', 'srcdoc', 'is'],
    ALLOW_DATA_ATTR: false,
  });
  for (const element of doc.body.querySelectorAll('[href], [src]')) {
    for (const attribute of ['href', 'src']) {
      const value = element.getAttribute(attribute);
      if (!value) continue;
      if (attribute === 'href' && value.startsWith('#')) continue;
      try {
        const resolved = new URL(value, archive.resolvedUrl || url);
        const href = resolved.href;
        if (attribute === 'href' && resolved.hash) {
          const page = new URL(archive.resolvedUrl || url);
          page.hash = '';
          const withoutHash = new URL(resolved);
          withoutHash.hash = '';
          if (withoutHash.href === page.href) {
            element.setAttribute(attribute, resolved.hash);
            continue;
          }
        }
        element.setAttribute(attribute, href);
      }
      catch { element.removeAttribute(attribute); }
    }
  }

  const fallback = doc.body;
  const fallbackText = plainText(fallback);
  let html = fallback.innerHTML;
  let title = archive.title || doc.querySelector('h1')?.textContent?.trim();
  const images = new Set([...doc.body.querySelectorAll('img[src]')].map(img => img.getAttribute('src')));
  // Readability can discard short notes and old table/font-based layouts. Keep
  // the intact sanitized body for those rather than gambling on a tiny extract.
  if (fallbackText.length >= 500) {
    try {
      const { Readability } = await import('@mozilla/readability');
      const copy = doc.cloneNode(true) as Document;
      // Readability overwrites a "lazy" image's src with any attribute that looks like an image URL.
      for (const img of copy.querySelectorAll('img[src]')) img.removeAttribute('class');
      const article = new Readability(copy).parse();
      if (article?.content && (article.textContent?.trim().length || 0) >= Math.min(500, fallbackText.length / 2)) {
        html = article.content;
        title = title || article.title || undefined;
      }
    } catch {
      // A failed lazy chunk or extraction must never make the captured page empty.
    }
  }

  const output = sanitizeReadableDocument(html, ownerDocument);
  // Only the server decides where an image loads from; extraction may not add an address.
  for (const img of output.body.querySelectorAll('img[src]')) {
    if (!images.has(img.getAttribute('src'))) img.removeAttribute('src');
  }
  if (!output.body.textContent?.trim() && archive.textContent.trim()) {
    for (const paragraph of archive.textContent.trim().split(/\n\s*\n/)) {
      const p = output.createElement('p');
      p.textContent = paragraph;
      output.body.appendChild(p);
    }
  }
  if (title && !output.body.querySelector('h1')) {
    const heading = output.createElement('h1');
    heading.textContent = title;
    output.body.insertBefore(heading, output.body.firstChild);
  }
  return { html: output.body.innerHTML, textContent: plainText(output.body), title };
}
