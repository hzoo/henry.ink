import { useCallback, useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { useLocation } from 'preact-iso';
import { contentStateSignal } from '@/henry-ink/signals';
import { InlineNotes } from '@/henry-ink/reader/InlineNotes';
import { observeSourceFragment } from '@/henry-ink/reader/fragments';
import { followReaderLink } from '@/henry-ink/reader/link-navigation';
import { keepReadingPosition } from '@/henry-ink/reader/position';
import { quotedSelection } from '@/src/lib/messaging';

export function ReadableDocument({ htmlContent }: { htmlContent: string }) {
  const article = contentStateSignal.value;
  const root = useSignal<HTMLDivElement | null>(null);
  const selection = useSignal('');
  const location = useLocation();
  const sourceUrl = article.type === 'success' ? article.url : undefined;
  const resolvedUrl = article.type === 'success' ? article.resolvedUrl : undefined;
  const setRoot = useCallback((element: HTMLDivElement | null) => { root.value = element; }, [root]);

  useEffect(() => {
    if (root.value) return observeSourceFragment(root.value);
  }, [root.value, htmlContent]);

  // The rendered value: an effect from the first render can otherwise see the ref early and mount twice.
  const rendered = root.value;
  useEffect(() => {
    if (!rendered || !sourceUrl) return;
    return keepReadingPosition({ url: sourceUrl, mode: 'md', root: rendered, scroller: rendered.closest<HTMLElement>('[data-reader-scroll]') });
  }, [rendered, htmlContent, sourceUrl]);

  useEffect(() => {
    const el = root.value;
    if (!el || !sourceUrl) return;
    const controller = new AbortController();
    el.addEventListener('click', event => followReaderLink(event, {
      doc: document, url: sourceUrl, resolvedUrl, route: location.route,
    }), { signal: controller.signal });
    return () => controller.abort();
  }, [root.value, sourceUrl, resolvedUrl]);

  useEffect(() => {
    selection.value = '';
    const el = root.value;
    if (!el) return;
    const controller = new AbortController();
    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() || '';
      const valid = Boolean(text && sel?.anchorNode && sel.focusNode && el.contains(sel.anchorNode) && el.contains(sel.focusNode));
      if (valid) {
        clearTimeout(clearTimer);
        clearTimer = undefined;
        selection.value = text;
      } else if (selection.peek() && !clearTimer) {
        // Defer clearing once so touch-tap blur on mobile still delivers onClick to the pill.
        clearTimer = setTimeout(() => {
          clearTimer = undefined;
          selection.value = '';
        }, 150);
      }
    }, { signal: controller.signal });
    return () => {
      clearTimeout(clearTimer);
      controller.abort();
      selection.value = '';
    };
  }, [root.value, htmlContent]);

  return <>
    {/* Always rendered: inserting a sibling before the article moves its node and drops the selection. */}
    <div className="pointer-events-none sticky top-3 z-10 flex h-0 justify-end overflow-visible">
      {selection.value && (
        <button
          type="button"
          className="pointer-events-auto h-8 px-3 rounded-full bg-[var(--ink-text)] text-[var(--ink-paper)] text-xs font-medium shadow-md hover:opacity-90 transition-opacity cursor-pointer"
          onPointerDown={event => event.preventDefault()}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            quotedSelection.value = selection.value;
            selection.value = '';
            window.getSelection()?.removeAllRanges();
          }}
        >
          Quote selection
        </button>
      )}
    </div>
    <div ref={setRoot}
      className="reader-prose prose prose-lg dark:prose-invert max-w-none leading-[1.7] overflow-wrap-anywhere break-words"
      dangerouslySetInnerHTML={{ __html: htmlContent }} />
    {root.value && article.type === 'success' && <InlineNotes root={root.value} article={article} />}
  </>;
}
