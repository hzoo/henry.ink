import { useSignal, useSignalEffect } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { type ArticleIndex, indexArticle, matchesArticleTarget } from '@/src/lib/annotations/anchors';
import { indexPassages, ownWords } from '@/src/lib/annotations/passages';
import { postText, quotingPost } from '@/src/lib/highlights/extractQuotes';
import { readerNotes, noteSource, noteText } from '@/henry-ink/reader/notes';
import { pagePosts, pagePostsUrl, readerAnchors } from '@/src/lib/highlights/signals';
import type { ArticleContent } from '@/henry-ink/signals';
import { drawPageNotes, type Reply, type Voice } from '@/henry-ink/reader/page-notes';
import { fetchProcessedThread, type Thread } from '@/src/lib/threadUtils';
import { getPost } from '@/src/lib/utils/postUrls';

type Draft = Omit<Voice, 'range'> & { find: () => Range[] };

const toReplies = (threads: Thread[] = []): Reply[] => threads.map(({ post, replies }) => ({
  author: post.author.displayName || post.author.handle, words: postText(post), href: getPost(post.uri), replies: toReplies(replies),
}));

export function InlineNotes({ root, article }: { root: HTMLElement; article: ArticleContent }) {
  const { url, resolvedUrl } = article;
  const revision = useSignal(0);
  const index = useRef<{ root: HTMLElement; article: ArticleIndex; passages: ReturnType<typeof indexPassages>; titles: string[] } | null>(null);
  const observer = useRef<MutationObserver | null>(null);
  const ownedHosts = useRef(new WeakSet<Node>());
  const openId = useRef<string>();
  const sourceChanged = (records: MutationRecord[]) => records.some(record => {
    // Mobile Notes changes ancestor inertness without changing article text or
    // layout. Keep the note host alive while focus returns to the article.
    if (ownedHosts.current.has(record.target)) return false;
    if (record.type === 'attributes' && record.attributeName === 'inert' && !root.contains(record.target)) return false;
    return record.type !== 'childList' || [...record.addedNodes, ...record.removedNodes].some(node => !ownedHosts.current.has(node));
  });

  useLayoutEffect(() => {
    const view = root.ownerDocument.defaultView;
    if (!view) return;
    index.current = null;
    revision.value++;
    const invalidate = () => { index.current = null; revision.value++; };
    const watch = new view.MutationObserver(records => {
      if (sourceChanged(records)) invalidate();
    });
    observer.current = watch;
    watch.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    for (let parent = root.parentElement; parent; parent = parent.parentElement) {
      watch.observe(parent, { attributes: true });
    }
    if (root.ownerDocument.head) watch.observe(root.ownerDocument.head, { subtree: true, childList: true, characterData: true, attributes: true });
    const controller = new AbortController();
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    // Dragging the panel or changing mobile browser chrome can emit many resizes.
    const resize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(invalidate, 100);
    };
    const appeared = (event: Event) => {
      if (index.current?.article.unseen.has(event.target as Element)) invalidate();
    };
    root.ownerDocument.addEventListener('animationend', appeared, { signal: controller.signal });
    root.ownerDocument.addEventListener('transitionend', appeared, { signal: controller.signal });
    view.addEventListener('resize', resize, { signal: controller.signal });
    view.visualViewport?.addEventListener('resize', resize, { signal: controller.signal });
    return () => {
      watch.disconnect();
      observer.current = null;
      controller.abort();
      clearTimeout(resizeTimer);
      index.current = null;
    };
  }, [root, article]);

  useSignalEffect(() => {
    revision.value;
    const notes = readerNotes.value;
    const ranges = (found: (Range | null)[]) => found.filter(range => range !== null);
    const drafts: Draft[] = notes.status === 'ready' && notes.url === url ? notes.items
      .filter(note => !note.labels.length && matchesArticleTarget(note.target, url, resolvedUrl) && note.anchor.kind === 'quote')
      .map(note => ({
        id: note.uri, find: () => ranges([index.current!.article.find(note.anchor as { exact: string; prefix?: string; suffix?: string })]),
        author: note.author.name || note.author.handle || note.author.did,
        words: note.body?.kind === 'text' ? note.body.text.trim() || note.description?.trim() || ''
          : note.body ? noteText(note) : note.description?.trim() || '',
        source: noteSource(note), createdAt: note.createdAt, likes: 0, replies: 0,
        href: `https://margin.at/annotation/${encodeURIComponent(note.uri)}`,
      })) : [];
    const posts = pagePostsUrl.value === url ? pagePosts.value : null;
    for (const post of posts ?? []) {
      const record = post.record as { createdAt?: unknown };
      const draft: Draft = { id: post.uri, author: post.author.displayName || post.author.handle, words: '', source: 'Bluesky',
        likes: post.likeCount ?? 0, replies: post.replyCount ?? 0, href: getPost(post.uri),
        createdAt: typeof record.createdAt === 'string' ? record.createdAt : undefined,
        find: () => {
          const passages = index.current!.passages(quotingPost(post, index.current!.titles));
          draft.words = ownWords(postText(post), passages, url);
          return ranges(passages.map(({ start, end }) => index.current!.article.range(start, end)));
        } };
      drafts.push(draft);
    }
    if (sourceChanged(observer.current?.takeRecords() ?? [])) index.current = null;
    const placement = { article, root, posts, anchors: new Map<string, () => HTMLElement | null>() };
    const clearPlacement = () => { if (readerAnchors.peek() === placement) readerAnchors.value = null; };
    if (!drafts.length) { readerAnchors.value = placement; return clearPlacement; }
    if (index.current?.root !== root) {
      const indexed = indexArticle(root);
      const titles = [article.title, ...Array.from(root.querySelectorAll('h1'), heading => heading.textContent)].filter(title => !!title?.trim()) as string[];
      index.current = { root, article: indexed, passages: indexPassages(indexed.text), titles };
    }
    const seen = new Set<string>();
    const voices = drafts.filter(({ id }) => !seen.has(id) && seen.add(id))
      .flatMap(draft => draft.find().map((range): Voice => ({ ...draft, range })))
      .sort((a, b) => Number(!!b.words) - Number(!!a.words)).slice(0, 100);
    const controller = new AbortController();
    const drawn = drawPageNotes({ root, voices, owned: ownedHosts.current, openId: openId.current,
      loadReplies: async id => toReplies((await fetchProcessedThread(id, controller.signal)).replies) });
    placement.anchors = drawn.anchors;
    readerAnchors.value = placement;
    return () => {
      controller.abort();
      openId.current = drawn.openId();
      drawn.destroy();
      clearPlacement();
    };
  });
  return null;
}
