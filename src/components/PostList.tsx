import type { AppBskyFeedDefs } from "@atcute/bluesky";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { FullPost } from "@/src/components/post/FullPost";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { linkedPostRkey, pageResponses, targetPostRkey } from "@/src/lib/highlights/signals";
import { showCommentDialog, currentUrl } from "@/src/lib/messaging";
import { getPost } from "@/src/lib/utils/postUrls";

type Post = AppBskyFeedDefs.PostView;
const rkey = (post: Post) => post.uri.split("/").at(-1);

function Posts({ posts }: { posts: Post[] }) {
	const url = currentUrl.value;
	const visibleCount = useSignal(20);
	const target = targetPostRkey.value;
	const targetIndex = target ? posts.findIndex(post => rkey(post) === target) : -1;
	const shown = Math.max(visibleCount.value, targetIndex + 1);
	useEffect(() => { visibleCount.value = 20; }, [url]);

	return (
		<>
			{posts.slice(0, shown).map(post => <FullPost key={post.cid} post={post} />)}
			{posts.length > shown && (
				<button type="button" class="ink-action mx-4" onClick={() => { visibleCount.value = shown + 20; }}>
					Show more discussions
				</button>
			)}
		</>
	);
}

function Sharers({ posts }: { posts: Post[] }) {
	const people = [...new Map(posts.map(post => [post.author.did, post])).values()];
	return (
		<details class="note-disclosure border-b border-[var(--ink-rule)]">
			<summary class="flex min-h-10 cursor-pointer items-center gap-3 px-4 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)]">
				<span>Shared by {people.length} {people.length === 1 ? "person" : "people"}</span>
				<ReaderIcon name="chevron" class="note-chevron ml-auto" />
			</summary>
			<ul class="flex flex-wrap gap-x-4 px-4 pb-3 text-xs" aria-label="People who shared this page">
				{people.map(post => (
					<li key={post.uri} class="min-w-0">
						<a class="inline-flex min-h-8 items-center break-words text-[var(--ink-accent)] hover:underline" href={getPost(post.uri)} target="_blank" rel="noopener noreferrer">
							{post.author.displayName || post.author.handle}
						</a>
					</li>
				))}
			</ul>
		</details>
	);
}

export function PostList({ posts }: { posts: Post[] }) {
	const places = pageResponses.value?.url === currentUrl.value ? pageResponses.value : null;
	const linked = linkedPostRkey.value;
	const bare = posts.filter(post => places?.bare.has(post.uri) && rkey(post) !== linked);
	const quoting = posts.filter(post => places?.quoting.has(post.uri));
	const said = posts.filter(post => !bare.includes(post) && !quoting.includes(post));

	return (
		<>
			<Posts posts={said} />
			{bare.length > 0 && <Sharers posts={bare} />}
			{quoting.length > 0 && (
				<section aria-label="Quoting a passage">
					{said.length + bare.length > 0 && <h2 class="px-4 pt-4 text-xs font-medium text-[var(--ink-muted)]">Quoting a passage</h2>}
					<Posts posts={quoting} />
				</section>
			)}
			<div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 text-xs text-[var(--ink-muted)]">
				<button type="button" class="ink-button" onClick={() => { showCommentDialog.value = true; }}>Add a comment</button>
				<p>or select page text to quote it</p>
			</div>
		</>
	);
}
