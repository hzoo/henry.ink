import { useEffect } from "preact/hooks";
import { useRoute } from "preact-iso";
import { useQuery } from "@tanstack/react-query";
import { getProfile, getAuthorFeed, SignedInOnlyError } from "@/src/lib/bsky";
import { filterProfilePosts } from "@/src/lib/profileFilters";
import { ProfilePost } from "@/henry-ink/components/ProfilePost";
import { ProfileHeader } from "@/src/components/ProfileHeader";
import { atCuteState, awaitingStoredLogin, useAtCute } from "@/src/lib/oauth";

export function ProfilePage() {
	const routeInfo = useRoute();
	const username = routeInfo.params?.username as string;
	const state = atCuteState.value;
	const rpc = state?.rpc ?? null;

	useAtCute();

	const restoring = awaitingStoredLogin.value;

	// Update page title reactively
	useEffect(() => {
		if (!username) return;
		document.title = `${username} | henry.ink`;
	}, [username]);

	// Fetch profile data
	const profileQuery = useQuery({
		queryKey: ["profile", username, state?.session.info.sub ?? null],
		queryFn: ({ signal }) => getProfile(username, { signal, rpc }),
		enabled: !!username && !restoring,
		staleTime: 60 * 1000,
	});

	// Fetch author feed
	const feedQuery = useQuery({
		queryKey: ["authorFeed", username, state?.session.info.sub ?? null],
		queryFn: ({ signal }) => getAuthorFeed(username, { signal, rpc }),
		enabled: !!username && !restoring,
		staleTime: 60 * 1000,
	});

	// Filter posts to only show ones with links or quotes
	const filteredPosts = feedQuery.data?.feed
		? filterProfilePosts(feedQuery.data.feed.map(item => item.post))
		: [];

	const profile = profileQuery.data;
	const isLoading = restoring || profileQuery.isLoading || feedQuery.isLoading;
	const signedInOnly = profileQuery.error instanceof SignedInOnlyError;
	const error = profileQuery.error || feedQuery.error;

	return (
		<div className="min-h-screen bg-[var(--ink-paper)] text-[var(--ink-text)]">
			<div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
				<a href="/" className="mb-6 inline-flex min-h-10 items-center font-serif text-sm text-[var(--ink-muted)] hover:text-[var(--ink-text)] hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink-accent)]">← henry.ink</a>
			{isLoading && (
				<div class="flex items-center gap-2 py-8 text-xs text-[var(--ink-muted)]" role="status">
					Loading profile…
				</div>
			)}

				{signedInOnly && (
					<p role="status" className="py-8 text-sm text-[var(--ink-muted)]">Sign in to Bluesky to see this profile.</p>
				)}

				{error && !signedInOnly && (
					<div role="alert" className="py-4 text-sm text-[var(--ink-text)]">
						<p>This profile couldn’t be loaded.</p>
						<button type="button" disabled={profileQuery.isFetching || feedQuery.isFetching}
							onClick={() => {
								if (profileQuery.isError) void profileQuery.refetch();
								if (feedQuery.isError) void feedQuery.refetch();
							}}
							className="mt-1 inline-flex min-h-10 items-center rounded text-xs text-[var(--ink-muted)] underline underline-offset-4 hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink-accent)] disabled:opacity-50">Try again</button>
					</div>
				)}

				{profile && (
					<>
						{/* Profile Header */}
						<ProfileHeader
							profile={profile}
						/>

						{/* Posts Section */}
						<div className="mb-3 sm:mb-4">
							<h2 className="text-base sm:text-lg font-semibold text-[var(--ink-text)]">
								Annotations in recent activity
								{feedQuery.data && <span className="ml-2 text-sm font-normal text-[var(--ink-muted)]">
									({filteredPosts.length} posts)
								</span>}
							</h2>
						</div>

						{filteredPosts.length > 0 ? (
							<div className="divide-y divide-[var(--ink-rule)] border-t border-[var(--ink-rule)]">
								{filteredPosts.map((post) => (
									<div key={post.uri}>
										<ProfilePost
											post={post}
											displayItems={["avatar", "displayName", "handle"]}
										/>
									</div>
								))}
							</div>
						) : feedQuery.data && (
							<div className="py-8 text-sm text-[var(--ink-muted)]">
								<p>No annotations found in recent activity.</p>
							</div>
						)}

					</>
				)}
			</div>
		</div>
	);
}
