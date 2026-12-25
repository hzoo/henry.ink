import { Fragment, type JSX } from "preact";
import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { segmentize } from "@atcute/bluesky-richtext-segmenter";

import { isRecord } from "@/src/lib/postActions";
import { getPost } from "@/src/lib/utils/postUrls";
import { currentUrl } from "@/src/lib/messaging";
import { sameArticle } from "@/src/lib/annotations/anchors";
import { postParts } from "@/src/lib/post-quote";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { webUrl } from "@/src/lib/utils/webUrl";

interface Props {
	post: AppBskyFeedDefs.PostView;
	quoteShown?: boolean;
}

export function PostText(props: Props) {
	const { post } = props;
	const { record } = post;
	const postRecord = isRecord(record) ? record : null;
	const { quote, text, facets } = postParts(postRecord);
	const tags = postRecord?.tags ?? [];

	const segments = segmentize(text, facets);

	const content: { text: string; component: JSX.Element }[] = [];

	for (const segment of segments) {
		const feature = segment.features?.[0]; // One feature per segment in practice

		if (feature && feature.$type === "app.bsky.richtext.facet#mention") {
			content.push({
				text: segment.text,
				component: (
					<>
						{feature.did && (
							<a
								className="text-[var(--ink-accent)] hover:underline break-after-auto"
								target="_blank"
								rel="noopener noreferrer"
								href={`https://bsky.app/profile/${encodeURIComponent(feature.did)}`}
								onClick={(e: MouseEvent) => e.stopPropagation()}
							>
								{segment.text}
							</a>
						)}
					</>
				),
			});
		} else if (feature && feature.$type === "app.bsky.richtext.facet#link") {
			const url = feature.uri;
			if (url && sameArticle(url, currentUrl.value)) {
				const postUrl = getPost(post.uri);
				content.push({
					text: "",
					component: (
						<a
							href={postUrl}
							target="_blank"
							rel="noopener noreferrer"
							aria-label="Open post on Bluesky"
							title="Open post on Bluesky"
							className="inline-block align-[-3px] text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
							onClick={(e: MouseEvent) => e.stopPropagation()}
						>
							<ReaderIcon name="external" />
						</a>
					),
				});
				continue;
			}
			const href = webUrl(url);
			if (!href) {
				content.push({
					text: segment.text,
					component: <span>{segment.text}</span>,
				});
				continue;
			}
			content.push({
				text: segment.text,
				component: (
					<a
						className="text-[var(--ink-accent)] hover:underline break-all"
						href={href}
						target="_blank"
						rel="noopener noreferrer"
						onClick={(e: MouseEvent) => e.stopPropagation()}
					>
						{segment.text}
					</a>
				),
			});
		} else if (feature && feature.$type === "app.bsky.richtext.facet#tag") {
			const encodedTag = encodeURIComponent(feature.tag);
			content.push({
				text: segment.text,
				component: (
					<a
						href={`https://bsky.app/hashtag/${encodedTag}`}
						target="_blank"
						rel="noopener noreferrer"
						className="text-[var(--ink-accent)] hover:underline"
						onClick={(e: MouseEvent) => e.stopPropagation()}
					>
						{segment.text}
					</a>
				),
			});
		} else {
			content.push({
				text: segment.text,
				component: <span>{segment.text}</span>,
			});
		}
	}

	return (<>
		{quote && !props.quoteShown && <blockquote className="ink-passage mb-2 text-sm">{quote}</blockquote>}
		{(text || tags.length > 0) && <div
			dir="auto"
			className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink-text)] [overflow-wrap:anywhere]"
		>
			{content.map((segment, i) => (
				<Fragment key={`${segment.text}-${i}`}>{segment.component}</Fragment>
			))}
			{tags.length > 0 && (
				<div className="flex flex-wrap gap-2 my-2">
					{tags.map((tag: string) => (
						<span
							key={tag}
							className="text-[var(--ink-accent)] text-sm"
						>
							#{tag}
						</span>
					))}
				</div>
			)}
		</div>}
	</>);
}
