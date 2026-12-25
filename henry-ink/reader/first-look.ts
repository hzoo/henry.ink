import type { ArchiveResponse } from '@/api/archive/routes';
import { ARTICLE_END, ARTICLE_META, FAILURE_META, FIRST_LOOK_ID, FIRST_LOOK_PATH, type FirstLookArticle } from '@/src/lib/first-look';
import { READER_DOCTYPES } from '@/src/lib/archive-document-mode';
import { READER_ROOT_ATTRIBUTES } from '@/src/lib/reader-html-policy';

const POLL_MS = 30;
const FRAME_WAIT_MS = 8000;
const SETTLE_MS = 3000;
const STILL_MS = 150;
const STILL_LIMIT_MS = 1500;

const holder = () => typeof document === 'undefined' ? null : document.getElementById(FIRST_LOOK_ID);
const frameIn = (element: Element | null) => element?.querySelector('iframe') ?? null;

export function dropFirstLook(): void {
  holder()?.remove();
}

function rootAttributes(element: Element): Record<string, string> {
  return Object.fromEntries(READER_ROOT_ATTRIBUTES.flatMap(name => {
    const value = element.getAttribute(name);
    return value === null ? [] : [[name, value]];
  }));
}

/** The article in the page the server drew, the refusal it met, or nothing usable. */
export function readArticlePage(doc: Document, url: string): ArchiveResponse | Response | undefined {
  const failure = doc.head?.querySelector<HTMLMetaElement>(`meta[name="${FAILURE_META}"]`);
  if (failure) {
    const status = Number(failure.content);
    if (!Number.isInteger(status) || status < 400 || status > 599) return undefined;
    const retryAfter = failure.dataset.retryAfter;
    return new Response(null, { status, headers: retryAfter ? { 'Retry-After': retryAfter } : {} });
  }
  if (doc.lastChild?.nodeType !== 8 || doc.lastChild.nodeValue !== ARTICLE_END) return undefined;
  const meta = doc.head?.querySelector<HTMLMetaElement>(`meta[name="${ARTICLE_META}"]`);
  if (!meta || !doc.body) return undefined;
  const article = JSON.parse(meta.content) as FirstLookArticle;
  if (article.url !== url || !Object.hasOwn(READER_DOCTYPES, article.documentMode)) return undefined;
  return {
    url,
    resolvedUrl: article.resolvedUrl,
    title: article.title,
    strippedScripts: article.strippedScripts,
    html: `${READER_DOCTYPES[article.documentMode]}<html><head></head>${doc.body.outerHTML}</html>`,
    css: doc.head.querySelector('style')?.textContent ?? '',
    textContent: doc.body.textContent ?? '',
    htmlAttrs: rootAttributes(doc.documentElement),
    bodyAttrs: rootAttributes(doc.body),
  };
}

export async function takeFirstLook(url: string, signal: AbortSignal): Promise<ArchiveResponse | Response | undefined> {
  const frame = frameIn(holder());
  if (!frame || new URL(frame.src).searchParams.get('url') !== url) return undefined;
  const started = performance.now();
  for (;;) {
    signal.throwIfAborted();
    if (!frame.isConnected) return undefined;
    const doc = frame.contentDocument;
    if (!doc) return undefined;
    try {
      if (new URL(doc.URL).pathname === FIRST_LOOK_PATH) {
        if (doc.readyState !== 'loading') return readArticlePage(doc, url);
      } else if (performance.now() - started > FRAME_WAIT_MS) return undefined;
    } catch { return undefined; }
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
  }
}

/** Swaps the first look for the reader's own frame once that frame looks the same, without moving the page. */
export async function handOver(frame: HTMLIFrameElement, signal: AbortSignal): Promise<void> {
  const element = holder();
  const first = frameIn(element);
  const view = frame.contentWindow;
  if (!element || !first || !view) return;
  const abandoned = () => signal.aborted || !element.isConnected;
  const deadline = performance.now() + SETTLE_MS;
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  while (!abandoned() && performance.now() < deadline
    && (view.document.fonts.status === 'loading' || view.document.readyState !== 'complete')) await wait(POLL_MS);
  let at = first.contentWindow?.scrollY ?? 0;
  let stillSince = performance.now();
  const latest = performance.now() + STILL_LIMIT_MS;
  while (!abandoned() && performance.now() - stillSince < STILL_MS && performance.now() < latest) {
    await wait(POLL_MS);
    const now = first.contentWindow?.scrollY ?? 0;
    if (now !== at) { at = now; stillSince = performance.now(); }
  }
  if (abandoned()) return;
  if (at > 0) view.scrollTo({ top: at, left: first.contentWindow?.scrollX ?? 0, behavior: 'instant' });
  const focused = document.activeElement === first;
  element.remove();
  if (focused) frame.focus({ preventScroll: true });
}
