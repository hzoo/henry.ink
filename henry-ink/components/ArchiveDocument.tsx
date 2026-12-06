import { useEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { apiBase } from '@/src/lib/api-url';
import { useLocation } from 'preact-iso';
import { createReaderDocument, type ReaderDocumentMode } from '@/henry-ink/reader/document';
import { InlineNotes } from '@/henry-ink/reader/InlineNotes';
import { quotedSelection } from '@/src/lib/messaging';
import { sameArticle } from '@/src/lib/annotations/anchors';
import type { ArticleContent } from '@/henry-ink/signals';
import { observeSourceFragment } from '@/henry-ink/reader/fragments';
import { readerPathForUrl } from '@/src/lib/reader-url';

interface Props {
  html: string; css: string; url: string; title?: string;
  resolvedUrl?: string;
  htmlAttrs?: Record<string, string>; bodyAttrs?: Record<string, string>;
  documentMode?: ReaderDocumentMode;
  article: ArticleContent;
}

export function ArchiveDocument(props: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useSignal<{ article: ArticleContent; root: HTMLElement } | null>(null);
  const selection = useSignal('');
  const location = useLocation();
  useEffect(() => {
    if (loaded.value?.article === props.article) return observeSourceFragment(loaded.value.root);
  }, [loaded.value, props.article]);
  useEffect(() => {
    loaded.value = null;
    selection.value = '';
    const iframe = frame.current;
    if (!iframe) return;
    const controller = new AbortController();
    let attachedDoc: Document | null = null;
    let rafId = 0;
    let clearTimer: ReturnType<typeof setTimeout> | undefined;

    const documentUrl = URL.createObjectURL(new Blob([createReaderDocument({
      ...props, assetOrigin: apiBase,
    })], { type: 'text/html' }));

    const attach = () => {
      if (controller.signal.aborted) return;
      const doc = iframe.contentDocument;
      if (!doc?.body || doc === attachedDoc) return;
      if (doc.URL !== documentUrl) return;
      if (doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', attach, { once: true, signal: controller.signal });
        return;
      }
      attachedDoc = doc;
      cancelAnimationFrame(rafId);
      loaded.value = { article: props.article, root: doc.body };
      doc.addEventListener('selectionchange', () => {
        const text = doc.getSelection()?.toString().trim() || '';
        if (text) {
          clearTimeout(clearTimer);
          clearTimer = undefined;
          selection.value = text;
        } else if (selection.peek() && !clearTimer) {
          clearTimer = setTimeout(() => {
            clearTimer = undefined;
            selection.value = '';
          }, 150);
        }
      }, { signal: controller.signal });
      doc.addEventListener('click', event => {
        const target = event.target as Element | null;
        const link = target?.closest?.('a');
        if (!link) return;
        event.preventDefault();
        const href = link.getAttribute('href');
        if (!href) return;
        try {
          const destination = new URL(href, props.resolvedUrl || props.url);
          if (!['https:', 'http:'].includes(destination.protocol) || destination.username || destination.password) return;
          const destHash = destination.hash;
          destination.hash = '';
          const readerPath = readerPathForUrl(destination.href);
          if (event.ctrlKey || event.metaKey || link.target === '_blank') {
            const sameSite = destination.origin === new URL(props.resolvedUrl || props.url).origin;
            window.open(sameSite ? `${window.location.origin}${readerPath}${destHash}` : destination.href + destHash, '_blank', 'noopener,noreferrer');
          } else if (href.startsWith('#') || (destHash && (sameArticle(destination.href, props.url) || (!!props.resolvedUrl && sameArticle(destination.href, props.resolvedUrl))))) {
            window.location.hash = destHash;
            if (!destHash) doc.defaultView?.scrollTo(0, 0);
            else {
              const id = decodeURIComponent(destHash.slice(1));
              (doc.getElementById(id) || doc.getElementsByName(id)[0])?.scrollIntoView();
            }
          } else {
            location.route(destination.origin === window.location.origin ? destination.pathname + destination.search + destHash : `${readerPath}${destHash}`);
          }
        } catch { /* Invalid source links are inert. */ }
      }, { signal: controller.signal });
    };

    const pollReady = () => {
      if (attachedDoc || controller.signal.aborted) return;
      attach();
      if (!attachedDoc) rafId = requestAnimationFrame(pollReady);
    };

    iframe.addEventListener('load', attach, { signal: controller.signal });
    iframe.src = documentUrl;
    rafId = requestAnimationFrame(pollReady);
    return () => { clearTimeout(clearTimer); controller.abort(); cancelAnimationFrame(rafId); loaded.value = null; URL.revokeObjectURL(documentUrl); };
  }, [props.article, props.html, props.css, props.url, props.title, props.htmlAttrs, props.bodyAttrs, props.documentMode]);
  return <div class="relative flex-1 min-h-0 flex flex-col">
    {loaded.value?.article === props.article && selection.value && <div class="absolute right-4 top-3 z-10">
      <button type="button" onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()} class="px-3 py-1.5 rounded-full bg-[var(--ink-text)] text-[var(--ink-paper)] text-xs font-medium shadow-md hover:opacity-90 transition-opacity cursor-pointer" onClick={() => { quotedSelection.value = selection.value; selection.value = ''; }}>Quote selection</button>
    </div>}
    <iframe ref={frame} title={props.title || 'Original article layout'} sandbox="allow-same-origin" referrerPolicy="no-referrer" class="w-full flex-1 min-h-[65vh] border-0 bg-white" />
    {loaded.value?.article === props.article && <InlineNotes key={props.url} root={loaded.value.root} article={props.article} />}
  </div>;
}
