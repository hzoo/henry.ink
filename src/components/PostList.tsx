import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { FullPost } from "@/src/components/post/FullPost";
import { targetPostRkey } from "@/src/lib/highlights/signals";
import { showCommentDialog, currentUrl } from "@/src/lib/messaging";

export function PostList({ posts }: { posts: AppBskyFeedDefs.PostView[] }) {
	const url = currentUrl.value;
	const visibleCount = useSignal(20);
	const target = targetPostRkey.value;
	const targetIndex = target ? posts.findIndex(post => post.uri.split('/').at(-1) === target) : -1;
	const shown = Math.max(visibleCount.value, targetIndex + 1);
	useEffect(() => { visibleCount.value = 20; }, [url]);

	return (
		<>
			{posts.slice(0, shown).map(post => <FullPost key={post.cid} post={post} />)}
			{posts.length > shown && (
				<button type="button" class="ink-action mx-4" onClick={() => { visibleCount.value = shown + 20; }}>
					Show more discussions
				</button>
			)}
			<div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 text-xs text-[var(--ink-muted)]">
				<button type="button" class="ink-button" onClick={() => { showCommentDialog.value = true; }}>Add a comment</button>
				<p>or select page text to quote it</p>
			</div>
		</>
	);
}
