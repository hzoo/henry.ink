import type {
	AppBskyFeedDefs,
	AppBskyEmbedImages,
	AppBskyEmbedRecord,
	AppBskyEmbedExternal,
	AppBskyEmbedRecordWithMedia,
	AppBskyEmbedVideo,
} from "@atcute/bluesky";
import { getPost } from "@/src/lib/utils/postUrls";
import { currentUrl } from "@/src/lib/messaging";
import { sameArticle } from "@/src/lib/annotations/anchors";
import { webUrl } from "@/src/lib/utils/webUrl";

import { EmbeddedRecordView } from "@/src/components/post/EmbeddedRecordView";

// Helper component for informational messages (can be moved to a separate file later)
function Info({ children }: { children: React.ReactNode }) {
	return (
		<div className="w-full rounded-xl border py-2 px-2.5 flex-row flex gap-2 bg-neutral-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 my-1">
			<p className="text-sm text-slate-600 dark:text-slate-300">{children}</p>
		</div>
	);
}

function ImageEmbed({ content }: { content: AppBskyEmbedImages.View }) {
	const images = content.images.slice(0, 4);
	const count = images.length;
	if (!count) return null;
	return <div className={`mt-2 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 ${count > 1 ? 'grid grid-cols-2 gap-1' : ''} ${count === 3 ? 'grid-rows-2 aspect-[4/3]' : count === 4 ? 'grid-rows-2 aspect-square' : ''}`}>
		{images.map((image, index) => <a key={image.thumb || index} href={webUrl(image.fullsize) ?? webUrl(image.thumb)}
			target="_blank" rel="noopener noreferrer" title="Open full-size image (new tab)"
			aria-label={image.alt || `Open image ${index + 1}`}
			className={`block min-h-0 min-w-0 overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500 ${count === 3 && index === 0 ? 'row-span-2' : ''}`}>
			<img src={image.thumb} alt={image.alt} loading="lazy"
				className={`w-full object-cover ${count === 1 ? 'h-auto max-h-[500px]' : count === 2 ? 'aspect-square' : 'h-full'}`} />
		</a>)}
	</div>;
}

// Helper function to get a nice domain from a URL
function toNiceDomain(url: string): string {
	try {
		const urlp = new URL(url);
		return urlp.host ? urlp.host.replace(/^www\./, "") : url;
	} catch (e) {
		return url; // Return original URL if parsing fails
	}
}

// External Link Embed Component
function ExternalEmbed({
	content,
}: { content: import("@atcute/bluesky").AppBskyEmbedExternal.View }) {
	// For now, we won't implement labelInfo from the example.

	if (
		content.external.uri &&
		sameArticle(content.external.uri, currentUrl.value)
	) {
		return null; // Don't render if the link is the same as the current URL
	}
	const href = webUrl(content.external.uri);
	if (!href) return null;

	return (
		<a
			href={href}
			target="_blank"
			rel="noopener noreferrer"
			className="block w-full rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors duration-150"
		>
			{content.external.thumb && (
				<img
					src={content.external.thumb}
					loading="lazy"
					alt={`Thumbnail for ${content.external.title}`}
					className="w-full aspect-[1.91/1] object-cover border-b border-slate-200 dark:border-slate-700"
				/>
			)}
			<div className="p-2">
				<p className="font-semibold text-sm text-slate-800 dark:text-slate-100 line-clamp-2 mb-0.5">
					{content.external.title}
				</p>
				{content.external.description && (
					<p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
						{content.external.description}
					</p>
				)}
				<div className="mt-1 pt-1 border-t border-slate-200 dark:border-slate-700">
					<p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
						🌐 {toNiceDomain(content.external.uri)}
					</p>
				</div>
			</div>
		</a>
	);
}

export function PostEmbed({ post }: { post: AppBskyFeedDefs.PostView }) {
	const { embed } = post;
	if (!embed || typeof embed !== "object") return null;
	const raw = embed as Record<string, unknown>;
	const type = typeof raw.$type === "string" ? raw.$type : undefined;

	if (type === "app.bsky.embed.images#view") {
		if (!Array.isArray(raw.images)) return null;
		return <ImageEmbed content={embed as AppBskyEmbedImages.View} />;
	}

	if (type === "app.bsky.embed.external#view") {
		const ext = raw.external as Record<string, unknown> | undefined;
		if (!ext || typeof ext.uri !== "string") return null;
		return <ExternalEmbed content={embed as AppBskyEmbedExternal.View} />;
	}

	if (type === "app.bsky.embed.record#view") {
		const record = raw.record as Record<string, unknown> | undefined;
		if (!record || typeof record !== "object") return null;
		const recordType = typeof record.$type === "string" ? record.$type : undefined;

		if (recordType === "app.bsky.embed.record#viewRecord") {
			if (typeof record.uri !== "string" || !record.author || typeof record.author !== "object") return null;
			return <EmbeddedRecordView record={record as unknown as AppBskyEmbedRecord.ViewRecord} />;
		}
		if (recordType === "app.bsky.embed.record#viewNotFound") {
			return <Info>Quoted post not found, it may have been deleted.</Info>;
		}
		if (recordType === "app.bsky.embed.record#viewBlocked") {
			return <Info>The quoted post is blocked.</Info>;
		}
		if (typeof record.uri !== "string") return null;

		return (
			<a
				href={getPost(record.uri)}
				target="_blank"
				rel="noopener noreferrer"
				className="mt-2 block text-sm text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline p-2 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
			>
				View Record
			</a>
		);
	}

	if (type === "app.bsky.embed.recordWithMedia#view") {
		const media = raw.media;
		const record = raw.record as Record<string, unknown> | undefined;
		return <>
			{media && typeof media === "object" && (
				<PostEmbed post={{ ...post, embed: media as AppBskyFeedDefs.PostView["embed"] }} />
			)}
			{record && typeof record === "object" && (
				<PostEmbed post={{ ...post, embed: { ...record, $type: 'app.bsky.embed.record#view' } as unknown as AppBskyFeedDefs.PostView["embed"] }} />
			)}
		</>;
	}

	if (type === "app.bsky.embed.video#view") {
		return (
			<a href={getPost(post.uri)} target="_blank" rel="noopener noreferrer"
				className="inline-flex min-h-10 items-center text-sm text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline">
				Watch video on Bluesky
			</a>
		);
	}

	if (type) {
		return <Info>Unsupported embed type: {type}</Info>;
	}

	return null;
}
