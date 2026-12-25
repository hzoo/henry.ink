import { useEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { apiBase } from '@/src/lib/api-url';
import { useLocation } from 'preact-iso';
import { createReaderDocument, type ReaderDocumentMode } from '@/henry-ink/reader/document';
import { articleSandbox } from '@/henry-ink/reader/frame-sandbox';
import { InlineNotes } from '@/henry-ink/reader/InlineNotes';
import { quotedSelection } from '@/src/lib/messaging';
import type { ArticleContent } from '@/henry-ink/signals';
import { observeSourceFragment } from '@/henry-ink/reader/fragments';
import { followReaderLink } from '@/henry-ink/reader/link-navigation';
import { handOver } from '@/henry-ink/reader/first-look';
import { keepReadingPosition } from '@/henry-ink/reader/position';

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
    if (loaded.value?.article !== props.article) return;
    return keepReadingPosition({ url: props.article.url, root: loaded.value.root, scroller: null });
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
      void handOver(iframe, controller.signal);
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
      doc.addEventListener('click', event => followReaderLink(event, {
        doc, url: props.url, resolvedUrl: props.resolvedUrl, route: location.route,
      }), { signal: controller.signal });
    };

    const pollReady = () => {
      if (attachedDoc || controller.signal.aborted) return;
      attach();
      if (!attachedDoc) rafId = requestAnimationFrame(pollReady);
    };

    iframe.addEventListener('load', () => {
      attach();
      // Polling only attaches ahead of subresources; after load, this listener is enough.
      cancelAnimationFrame(rafId);
    }, { signal: controller.signal });
    iframe.src = documentUrl;
    rafId = requestAnimationFrame(pollReady);
    return () => { clearTimeout(clearTimer); controller.abort(); cancelAnimationFrame(rafId); loaded.value = null; URL.revokeObjectURL(documentUrl); };
  }, [props.article, props.html, props.css, props.url, props.title, props.htmlAttrs, props.bodyAttrs, props.documentMode]);
  return <div class="relative flex-1 min-h-0 flex flex-col">
    {loaded.value?.article === props.article && selection.value && <div class="absolute right-4 top-3 z-10">
      <button type="button" onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()} class="px-3 py-1.5 rounded-full bg-[var(--ink-text)] text-[var(--ink-paper)] text-xs font-medium shadow-md hover:opacity-90 transition-opacity cursor-pointer" onClick={() => { quotedSelection.value = selection.value; selection.value = ''; }}>Quote selection</button>
    </div>}
    <iframe ref={frame} title={props.title || 'Original article layout'} sandbox={articleSandbox()} referrerPolicy="no-referrer" class="w-full flex-1 min-h-[65vh] border-0 bg-white" />
    {loaded.value?.article === props.article && <InlineNotes key={props.url} root={loaded.value.root} article={props.article} />}
  </div>;
}
