import { useSignal } from "@preact/signals";
import type { AppBskyFeedDefs } from "@atcute/bluesky";

import { PostReplies } from "@/src/components/post/PostReplies";
import { RepliesError } from "@/src/components/post/RepliesError";
import { CompactPostActions } from "@/src/components/post/CompactPostActions";
import { PostEmbed } from "@/src/components/post/PostEmbed";
import { PostMeta } from "@/src/components/post/PostMeta";
import { PostText } from "@/src/components/post/PostText";
import { QuoteIndicator } from "@/src/components/highlights/QuoteIndicator";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { useThread } from "@/src/hooks/useThread";
import { isRecord } from "@/src/lib/postActions";
import { postParts } from "@/src/lib/post-quote";
import { getPost, getPostId } from "@/src/lib/utils/postUrls";

export function FullPost({ post: listed }: { post: AppBskyFeedDefs.PostView }) {
	const isExpanded = useSignal(false);
	const thread = useThread(listed.uri, isExpanded.value);
	const post = thread.data?.post ?? listed;
	const replies = thread.data?.replies;
	const record = isRecord(post.record) ? post.record : null;
	const { quote } = postParts(record);
	const root = record?.reply?.root;

	return (
		<article
			class="border-b border-[var(--ink-rule)] px-4 pb-1 text-sm"
			data-post-uri={post.uri}
			data-post-rkey={getPostId(post.uri)}
		>
			{quote && <blockquote class="ink-passage mt-3">{quote}</blockquote>}
			<PostMeta post={post}>
				{root && <a href={getPost(root.uri)} target="_blank" rel="noopener noreferrer" class="inline-flex min-h-10 shrink-0 items-center hover:text-[var(--ink-text)] hover:underline">in a thread</a>}
				<QuoteIndicator postUri={post.uri} />
			</PostMeta>
			<PostText post={post} quoteShown />
			<PostEmbed post={post} />
			<CompactPostActions post={post}>
				{((post.replyCount ?? 0) > 0 || !!replies?.length) && (
					<button
						type="button"
						aria-label={isExpanded.value ? "Hide replies" : "Load replies"}
						aria-expanded={isExpanded.value}
						class="ink-choice -mr-2 ml-auto gap-1"
						onClick={() => { isExpanded.value = !isExpanded.value; }}
					>
						Replies
						<ReaderIcon name="chevron" class={isExpanded.value ? "rotate-90" : ""} />
					</button>
				)}
			</CompactPostActions>
			{isExpanded.value && <>
				{thread.isLoading && <p class="flex min-h-10 items-center text-xs text-[var(--ink-muted)]" role="status">Loading replies…</p>}
				{thread.error && <RepliesError busy={thread.isFetching} onRetry={() => { void thread.refetch(); }} />}
				{replies && <PostReplies parent={post.uri} replies={replies} op={post.author.handle} />}
			</>}
		</article>
	);
}
