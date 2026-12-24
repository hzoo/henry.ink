import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { FullPost } from "./post/FullPost";
import type { PostFilter } from "@/src/lib/postFilters";
import { Filters } from "@/src/lib/postFilters";
import { useEffect } from "preact/hooks";
import { targetPostRkey } from "@/src/lib/highlights/signals";
import { showCommentDialog, currentUrl } from "@/src/lib/messaging";
import { Icon } from "@/src/components/Icon";
import { useSignal } from '@preact/signals';

export interface PostListProps {
	posts: AppBskyFeedDefs.PostView[];
}

const filters: PostFilter[] = [
	Filters.NoPins,
	Filters.MaxTags(3),
	Filters.BotPost,
];

export function PostList({ posts }: PostListProps) {
	const url = currentUrl.value;
	const visibleCount = useSignal(20);
	const target = targetPostRkey.value;
	const targetIndex = target ? posts.findIndex(post => post.uri.split('/').at(-1) === target) : -1;
	const shown = Math.max(visibleCount.value, targetIndex + 1);
	useEffect(() => { visibleCount.value = 20; }, [url]);

	return (
		<>
			{posts.slice(0, shown).map((post: AppBskyFeedDefs.PostView) => (
				<FullPost
					key={post.cid}
					postUri={post.uri}
					initialPost={post}
					filters={filters}
					displayItems={["avatar", "handle"]}
				/>
			))}
			{posts.length > shown && (
				<button
					className="px-4 py-3 text-xs text-[var(--ink-muted)] underline underline-offset-4 hover:text-[var(--ink-text)]"
					onClick={() => { visibleCount.value = shown + 20; }}
				>
					Show more discussions
				</button>
			)}

			<div className="px-4 py-6">
				<div className="space-y-2.5 text-center">
					<button
						onClick={() => (showCommentDialog.value = true)}
						className="inline-flex min-h-10 items-center rounded-md bg-[var(--ink-text)] px-4 py-2 text-xs font-medium text-[var(--ink-paper)] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink-accent)]"
					>
						<Icon name="send" className="mr-2 h-3.5 w-3.5" />
						Add your comment
					</button>
					<p className="text-xs text-[var(--ink-muted)]">
						Select page <span className="rounded bg-[var(--ink-highlight)] px-1 py-0.5 text-[var(--ink-text)]">text</span> to quote
					</p>
				</div>
			</div>
		</>
	);
}
