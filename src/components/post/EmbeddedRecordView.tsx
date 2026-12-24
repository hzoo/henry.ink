import type { AppBskyEmbedRecord, AppBskyFeedDefs } from "@atcute/bluesky";
import { PostText } from "@/src/components/post/PostText";
import { PostEmbed } from "@/src/components/post/PostEmbed";
import { PostMeta } from "@/src/components/post/PostMeta";

export function EmbeddedRecordView({ record }: { record: AppBskyEmbedRecord.ViewRecord }) {
	const post = {
		uri: record.uri,
		cid: record.cid,
		author: record.author,
		indexedAt: record.indexedAt,
		record: record.value,
	} as AppBskyFeedDefs.PostView;

	return (
		<article class="mt-2 min-w-0 rounded-md border border-[var(--ink-rule)] px-3 pb-3">
			<PostMeta post={post} />
			<PostText post={post} />
			{record.embeds?.map((embed, index) => (
				<PostEmbed key={index} post={{ ...post, embed } as AppBskyFeedDefs.PostView} />
			))}
		</article>
	);
}
