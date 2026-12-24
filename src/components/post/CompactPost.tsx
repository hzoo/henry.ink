import { useSignal } from "@preact/signals";
import type { AppBskyFeedDefs } from "@atcute/bluesky";

import { PostText } from "@/src/components/post/PostText";
import { PostMeta } from "@/src/components/post/PostMeta";
import { PostReplies } from "@/src/components/post/PostReplies";
import { RepliesError } from "@/src/components/post/RepliesError";
import { CompactPostActions } from "@/src/components/post/CompactPostActions";
import { PostEmbed } from "@/src/components/post/PostEmbed";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { useThread } from "@/src/hooks/useThread";
import type { Thread } from "@/src/lib/threadUtils";
import { getPostId } from "@/src/lib/utils/postUrls";
import { isHiddenPost } from "@/src/lib/postFilters";

interface CompactPostProps {
	post: AppBskyFeedDefs.PostView;
	depth?: number;
	op?: string;
	replies?: Thread[] | null;
}

export function CompactPost({ post, depth = 0, op, replies: loaded }: CompactPostProps) {
	const isExpanded = useSignal(true);
	const thread = useThread(post.uri, isExpanded.value && loaded === undefined && post.replyCount !== 0);
	if (isHiddenPost(post)) return null;

	const replies = loaded === undefined ? thread.data?.replies : loaded;
	const label = isExpanded.value ? "Collapse thread" : "Expand thread";
	return (
		<article class="min-w-0" data-post-rkey={getPostId(post.uri)}>
			<PostMeta post={post} op={op}>
				<button
					type="button"
					aria-label={label}
					title={label}
					aria-expanded={isExpanded.value}
					class="reader-icon-button ml-auto shrink-0"
					onClick={() => { isExpanded.value = !isExpanded.value; }}
				>
					<ReaderIcon name="chevron" class={isExpanded.value ? "rotate-90" : ""} />
				</button>
			</PostMeta>
			{isExpanded.value && <>
				<PostText post={post} />
				<PostEmbed post={post} />
				<CompactPostActions post={post} />
				{loaded === undefined && thread.error && <RepliesError busy={thread.isFetching} onRetry={() => { void thread.refetch(); }} />}
				{replies && <PostReplies parent={post.uri} replies={replies} depth={depth + 1} op={op} />}
			</>}
		</article>
	);
}
