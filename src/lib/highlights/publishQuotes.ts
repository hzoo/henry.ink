import { batch } from "@preact/signals";
import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { extractQuotesFromPosts } from "@/src/lib/highlights/extractQuotes";
import { extractedQuotes, quotesUrl } from "@/src/lib/highlights/signals";

/** Hands a page's quotes to the reader. No posts is an answer too: a shared discussion link stops waiting for one. */
export function publishQuotes(posts: AppBskyFeedDefs.PostView[], url: string): void {
	if (typeof browser !== "undefined" && browser.runtime?.id) return;
	batch(() => {
		extractedQuotes.value = extractQuotesFromPosts(posts).flatMap(({ post, quotes }) =>
			quotes.map((quote, index) => ({ id: `${post.uri}-${index}`, postUri: post.uri, quote, postData: post })));
		quotesUrl.value = url;
	});
}
