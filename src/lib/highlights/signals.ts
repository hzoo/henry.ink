import { signal } from "@preact/signals";
import type { AppBskyFeedDefs } from "@atcute/bluesky";
import type { ArticleContent } from "@/henry-ink/signals";

// The page's posts and their completed placement in the current reader document.
export const pagePosts = signal<AppBskyFeedDefs.PostView[]>([]);
export const pagePostsUrl = signal('');
export const readerAnchors = signal<{
	article: ArticleContent;
	root: HTMLElement;
	posts: AppBskyFeedDefs.PostView[] | null;
	anchors: Map<string, () => HTMLElement | null>;
} | null>(null);
export const articleEnd = signal<{ people: number; away: boolean; visit: () => void } | null>(null);
export const targetPostRkey = signal<string | null>(null);
/** The post this address links to, shown even when its kind is hidden. */
export const linkedPostRkey = signal<string | null>(null);

export function showReaderAnchor(id: string): boolean {
	const note = readerAnchors.peek()?.anchors.get(id)?.();
	if (!note?.isConnected) return false;
	window.dispatchEvent(new Event('henry:show-article'));
	note.scrollIntoView({ block: 'center' });
	window.requestAnimationFrame(() => {
		// Mobile Notes closes during the same render. Focus after article inertness
		// has cleared, and only while this exact target remains in the document.
		if (note.isConnected) note.focus({ preventScroll: true });
	});
	return true;
}
