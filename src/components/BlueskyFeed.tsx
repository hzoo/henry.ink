import {
	currentUrl,
	isAllowed,
	isSearchableUrl,
	isBlocked,
} from "@/src/lib/messaging";
import { LoadingItemList } from "@/src/components/LoadingItem";
import { ErrorMessage } from "@/src/components/ErrorMessage";
import { EmptyList } from "@/src/components/EmptyList";
import { cacheTimeAgo, type ErrorState } from "@/src/lib/signals";
import { autoFetchEnabled } from "@/src/lib/settings";
import { PostList } from "@/src/components/PostList";
import { publishQuotes } from "@/src/lib/highlights/publishQuotes";
import { searchBskyPosts } from "@/src/lib/bsky";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "preact/hooks";
import { atCuteState, awaitingStoredLogin, useAtCute } from "@/src/lib/oauth";
import type { AppBskyFeedDefs } from "@atcute/bluesky";

const MY_AUTH_ERROR_MESSAGE =
	"Bluesky search sometimes requires login due to high load. See:";
const AUTH_ERROR_LINK =
	"https://github.com/hzoo/henry.ink/issues/8";

export function BlueskyFeed({ autoAllowDomain }: { autoAllowDomain?: string }) {
	useAtCute();
	const url = currentUrl.value;
	const state = atCuteState.value;
	const rpc = state?.rpc ?? null;
	const isAllowedWithOverride =
		autoAllowDomain && window.location.hostname === autoAllowDomain
			? true
			: isAllowed.value;

	const wanted = isSearchableUrl.value && autoFetchEnabled.known.value && autoFetchEnabled.value && isAllowedWithOverride;
	const restoring = awaitingStoredLogin.value;

	const {
		data: fetchedPostsData,
		isLoading: queryIsLoading,
		isFetching,
		isError: queryIsError,
		error: queryError,
		dataUpdatedAt,
		refetch,
	} = useQuery<AppBskyFeedDefs.PostView[] | undefined>({
		queryKey: ["posts", url, state?.session.info.sub ?? null],
		queryFn: async ({ signal }) => {
			if (!url) return [];
			return (await searchBskyPosts(url, { signal, rpc })) || [];
		},
		enabled: wanted && !restoring,
	});

	useEffect(() => {
		cacheTimeAgo.value = dataUpdatedAt || null;
	}, [dataUpdatedAt]);

	useEffect(() => {
		if (fetchedPostsData) publishQuotes(fetchedPostsData, url);
	}, [fetchedPostsData, url]);

	const handleSearch = () => {
		if (isSearchableUrl.peek() && !isBlocked.peek()) void refetch();
	};

	return (
		<div className="flex-1 overflow-y-auto">
			{isBlocked.value ? <EmptyList autoAllowDomain={autoAllowDomain} onSearch={handleSearch} /> : <>
			{queryIsError && <div role="alert">
				<ErrorMessage
					message={
						queryError?.message?.startsWith(MY_AUTH_ERROR_MESSAGE)
							? ({
									message: MY_AUTH_ERROR_MESSAGE,
									link: AUTH_ERROR_LINK,
								} as ErrorState)
							: ((queryError?.message || "Failed to fetch posts") as string)
					}
				/>
				<button type="button" disabled={isFetching} onClick={handleSearch}
					className="mx-4 mb-3 min-h-10 rounded text-xs text-[var(--ink-muted)] underline underline-offset-4 hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] disabled:opacity-50">Try again</button>
			</div>}
			{queryIsLoading || (wanted && restoring) ? (
				<LoadingItemList />
			) : fetchedPostsData?.length ? (
				<PostList posts={fetchedPostsData} />
			) : !queryIsError && <EmptyList autoAllowDomain={autoAllowDomain} onSearch={handleSearch} />}
			</>}
		</div>
	);
}
