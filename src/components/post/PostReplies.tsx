import { CompactPost } from "@/src/components/post/CompactPost";
import type { Thread } from "@/src/lib/threadUtils";
import { getPost } from "@/src/lib/utils/postUrls";

const MAX_DEPTH = 10;
const MAX_INDENTS = 3;

export function PostReplies({ parent, replies, depth = 0, op }: { parent: string; replies: Thread[]; depth?: number; op?: string }) {
	if (!replies.length) return null;
	if (depth >= MAX_DEPTH) {
		return <a href={getPost(parent)} target="_blank" rel="noopener noreferrer" class="ink-action">Continue on Bluesky</a>;
	}
	const indented = depth === 0 || (replies.length > 1 && depth < MAX_INDENTS);
	return (
		<div class={indented ? "pl-4" : ""}>
			{replies.map(reply => <CompactPost key={reply.post.cid} post={reply.post} replies={reply.replies} depth={depth} op={op} />)}
		</div>
	);
}
