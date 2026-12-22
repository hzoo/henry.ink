import { effect } from '@preact/signals';
import type { ContentMode } from '@/henry-ink/signals';
import { currentUrl } from '@/src/lib/messaging';
import { parseReaderTarget } from '@/src/lib/reader-url';

/** A passage, found again by its text, so it survives the other reader mode and a reload of the document. */
interface Passage { text: string; nth: number; offset: number; within: number }

const positions = new Map<string, Passage[]>();
let mounted: { url: string; mode: ContentMode } | null = null;
let historyUrl = '';

const addressedUrl = () => parseReaderTarget(window.location.pathname + window.location.search)?.targetUrl;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    const url = addressedUrl();
    if (url && url !== currentUrl.peek()) historyUrl = url;
  });
  effect(() => {
    const url = currentUrl.value;
    if (url !== mounted?.url) mounted = null;
    if (url && url !== historyUrl) historyUrl = '';
  });
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 80);

function* textNodes(root: HTMLElement) {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const text = normalize(node.data);
    if (text.length >= 12 && !node.parentElement?.closest('style, script')) yield { node, text };
  }
}

function box(node: Text): DOMRect {
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
}

function pinned(node: Text): boolean {
  const view = node.ownerDocument.defaultView!;
  for (let element = node.parentElement; element && element !== node.ownerDocument.body; element = element.parentElement) {
    const position = view.getComputedStyle(element).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/** The first few visible passages: Text mode may not keep the topmost one. */
function visiblePassages(root: HTMLElement, top: number): Passage[] {
  const seen = new Map<string, number>();
  const found: Passage[] = [];
  for (const { node, text } of textNodes(root)) {
    const nth = seen.get(text) ?? 0;
    seen.set(text, nth + 1);
    const rect = box(node);
    if (!rect.height || rect.bottom <= top + 1 || pinned(node)) continue;
    const offset = rect.top - top;
    found.push({ text, nth, offset, within: offset < 0 ? -offset / rect.height : 0 });
    if (found.length === 5) break;
  }
  return found;
}

function locate(root: HTMLElement, passages: Passage[]): { rect: DOMRect; passage: Passage } | null {
  const matches = new Map<string, Text[]>(passages.map(passage => [passage.text, []]));
  for (const { node, text } of textNodes(root)) matches.get(text)?.push(node);
  for (const passage of passages) {
    const nodes = matches.get(passage.text)!;
    const node = nodes[passage.nth] ?? nodes[0];
    const rect = node && box(node);
    if (rect?.height) return { rect, passage };
  }
  return null;
}

/**
 * Remembers where the reader is in this article and, after a mode switch or a history
 * move, puts them back until they scroll for themselves.
 * `scroller` is null when the article is its own scrolling document.
 */
export function keepReadingPosition({ url, mode, root, scroller }: {
  url: string; mode: ContentMode; root: HTMLElement; scroller: HTMLElement | null;
}): () => void {
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const controller = new AbortController();
  const { signal } = controller;
  const viewportTop = () => scroller?.getBoundingClientRect().top ?? 0;
  const scrolled = () => scroller ? scroller.scrollTop : view.scrollY;

  const params = new URLSearchParams(window.location.search);
  const jumping = Boolean(window.location.hash || params.get('post') || params.get('channel'));
  const returning = historyUrl === url || (mounted?.url === url && mounted.mode !== mode);
  mounted = { url, mode };
  historyUrl = '';
  if (!returning && !jumping) positions.delete(url);
  const passages = returning && !jumping ? positions.get(url) : undefined;

  let restoring = false;
  let frame = 0;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    saveTimer = undefined;
    // A departing document can still scroll after the address has moved on.
    if (restoring || !root.isConnected || addressedUrl() !== url) return;
    const found = scrolled() > 4 ? visiblePassages(root, viewportTop()) : [];
    if (found.length) positions.set(url, found);
    else positions.delete(url);
  };
  doc.addEventListener('scroll', () => { saveTimer ??= setTimeout(save, 100); }, { capture: true, passive: true, signal });

  if (passages) {
    restoring = true;
    const resize = new ResizeObserver(() => schedule());
    const stop = () => {
      restoring = false;
      resize.disconnect();
      cancelAnimationFrame(frame);
      clearTimeout(settleTimer);
    };
    const apply = () => {
      if (!restoring || !root.isConnected) return;
      const match = locate(root, passages);
      if (!match) return;
      const { rect, passage } = match;
      const wanted = passage.offset < 0 ? -passage.within * rect.height : passage.offset;
      const delta = rect.top - viewportTop() - wanted;
      if (Math.abs(delta) > 1) (scroller ?? view).scrollBy({ top: delta, behavior: 'instant' });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    };
    // Images and notes keep moving the passage for a while after first layout.
    resize.observe(root);
    doc.addEventListener('load', schedule, { capture: true, signal });
    for (const target of new Set<Document>([document, doc])) {
      for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        target.addEventListener(type, stop, { capture: true, passive: true, signal });
      }
    }
    settleTimer = setTimeout(stop, 8000);
    signal.addEventListener('abort', stop);
    schedule();
  }

  return () => {
    controller.abort();
    clearTimeout(saveTimer);
  };
}
