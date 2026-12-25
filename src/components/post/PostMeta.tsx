import type { ComponentChildren } from "preact";
import { Avatar } from "@/src/components/Avatar";
import { getAuthorUrl, getPost } from "@/src/lib/utils/postUrls";
import { getFormattedDate, getTimeAgo } from "@/src/lib/utils/time";

interface PostMetaProps {
	post: { uri: string; indexedAt: string; author: { handle: string; displayName?: string; avatar?: string } };
	op?: string;
	children?: ComponentChildren;
}

export function PostMeta({ post, op, children }: PostMetaProps) {
	const { author } = post;
	const name = author.displayName?.trim() || author.handle;
	return (
		<div class="flex min-h-10 min-w-0 items-center gap-2 text-[11px] text-[var(--ink-muted)]">
			<Avatar src={author.avatar} name={name} />
			<a
				href={getAuthorUrl(author.handle)}
				target="_blank"
				rel="noopener noreferrer"
				title={author.handle}
				class={`min-w-0 truncate font-medium text-[var(--ink-text)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] ${op === author.handle ? "rounded bg-[var(--ink-highlight)] px-1" : ""}`}
			>
				{name}
			</a>
			<a
				href={getPost(post.uri)}
				target="_blank"
				rel="noopener noreferrer"
				title={getFormattedDate(post.indexedAt)}
				class="inline-flex min-h-10 shrink-0 items-center hover:text-[var(--ink-text)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
			>
				{getTimeAgo(post.indexedAt)}
			</a>
			{children}
		</div>
	);
}
