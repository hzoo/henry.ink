import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { PostText } from "@/src/components/post/PostText";
import { PostEmbed } from "@/src/components/post/PostEmbed";
import { CompactPostActions } from "@/src/components/post/CompactPostActions";
import { QuoteIndicator } from "@/src/components/highlights/QuoteIndicator";
import { Icon } from "@/src/components/Icon";
import { getAuthorUrl, getPost, getPostId } from "@/src/lib/utils/postUrls";
import { getTimeAgo } from "@/src/lib/utils/time";
import { isRecord } from "@/src/lib/postActions";

export type DisplayableItem = "avatar" | "displayName" | "handle";

interface ProfilePostProps {
	post: AppBskyFeedDefs.PostView;
	displayItems?: DisplayableItem[];
}

export function ProfilePost({ 
	post,
	displayItems = ["avatar", "displayName", "handle"]
}: ProfilePostProps) {
	if (!post || !post.author) {
		return (
			<div className="p-4 text-center text-[var(--ink-muted)]">
				Post data not available
			</div>
		);
	}

	const authorName = post.author.displayName || post.author.handle;
	const postAuthorUrl = getAuthorUrl(post.author.handle);
	const timeAgo = getTimeAgo(post.indexedAt);
	const rootPost =
		isRecord(post.record) && "reply" in post.record
			? post.record.reply?.root
			: null;

	return (
		<article
			className="border-b border-[var(--ink-rule)] text-[var(--ink-text)]"
			data-post-uri={post.uri}
			data-post-rkey={getPostId(post.uri)}
		>
			<div className="hover:bg-[var(--ink-surface)] transition-colors rounded-md p-3">
				<div className="flex flex-col">
					<div className="flex items-center pb-1">
						{displayItems.includes("avatar") && post.author.avatar && (
							<img
								loading="lazy"
								src={post.author.avatar}
								alt={authorName}
								className="w-[42px] h-[42px] rounded-full mr-2.5 flex-shrink-0"
							/>
						)}
						<div className="min-w-0 flex-1 flex flex-col text-sm">
							<div className="flex items-center flex-wrap gap-x-1 min-w-0">
								{displayItems.includes("displayName") && (
									<a
										href={postAuthorUrl}
										target="_blank"
										rel="noopener noreferrer"
										className="max-w-full font-semibold truncate hover:underline"
									>
										{authorName}
									</a>
								)}
								{displayItems.includes("handle") && (
									<a
										href={postAuthorUrl}
										target="_blank"
										rel="noopener noreferrer"
										className="max-w-full break-all text-[var(--ink-muted)]"
									>
										{post.author.handle}
									</a>
								)}
								{(displayItems.includes("displayName") ||
									displayItems.includes("handle")) && (
									<span className="text-[var(--ink-muted)]">·</span>
								)}
								<a
									href={getPost(post.uri)}
									target="_blank"
									rel="noopener noreferrer"
									className="text-[var(--ink-muted)] hover:underline"
								>
									{timeAgo}
								</a>
								<QuoteIndicator postUri={post.uri} />
							</div>
							{rootPost && (
								<div className="flex items-center gap-x-1 text-[var(--ink-muted)]">
									<a
										href={getPost(rootPost.uri)}
										target="_blank"
										rel="noopener noreferrer"
										className="hover:underline flex items-center gap-1"
									>
										<Icon
											name="arrowUturnLeft"
											className="h-3 w-3 inline-block"
										/>
										Reply
									</a>
								</div>
							)}
						</div>
					</div>

					<div className="ml-0">
						<div className="text-[var(--ink-text)]">
							<PostText post={post} />
						</div>
						
						{post.embed && (
							<div className="mt-2">
								<PostEmbed post={post} />
							</div>
						)}

						<div className="mt-2">
							<CompactPostActions post={post} />
						</div>
					</div>
				</div>
			</div>
		</article>
	);
}
