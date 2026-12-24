import { batch } from "@preact/signals";
import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { pagePosts, pagePostsUrl } from "@/src/lib/highlights/signals";

/** Hands a page's posts to the reader. No posts is an answer too: a shared discussion link stops waiting for one. */
export function publishPosts(posts: AppBskyFeedDefs.PostView[], url: string): void {
	if (typeof browser !== "undefined" && browser.runtime?.id) return;
	batch(() => {
		pagePosts.value = posts;
		pagePostsUrl.value = url;
	});
}
