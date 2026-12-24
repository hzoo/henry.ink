import type { AppBskyFeedDefs } from "@atcute/bluesky";
import type { Client } from "@atcute/client";
import { getPostThread, SignedInOnlyError } from "@/src/lib/bsky";
import { atCuteState } from "@/src/lib/oauth";
import { publicPosts } from "@/src/lib/signed-in-only";

const DEFAULT_FETCH_DEPTH = 11;

export type Thread = {
	post: AppBskyFeedDefs.PostView;
	replies?: Thread[];
};

function isThreadViewPost(
	v: unknown,
): v is AppBskyFeedDefs.ThreadViewPost {
	return (
		typeof v === "object" &&
		v !== null &&
		"$type" in v &&
		v.$type === "app.bsky.feed.defs#threadViewPost"
	);
}

function processThreadReplies(thread: Thread): Thread[] {
	if (!thread.replies) {
		return [];
	}

	return thread.replies.filter(isThreadViewPost).map((reply) => {
		const processedReply: Thread = {
			post: reply.post,
		};
		if (reply.replies?.length) {
			processedReply.replies = processThreadReplies(reply);
		}
		return processedReply;
	});
}

function publicThreads(threads: Thread[]): Thread[] {
	return threads.flatMap(({ post, replies }) =>
		publicPosts([post]).map(visible => ({ post: visible, ...(replies && { replies: publicThreads(replies) }) })));
}

export async function fetchProcessedThread(uri: string, signal?: AbortSignal, rpc?: Client | null): Promise<Thread> {
	const thread = (await getPostThread(uri, {
		depth: DEFAULT_FETCH_DEPTH,
		parentHeight: 0,
		signal,
		rpc,
	})) as Thread;
	const processed = { post: thread.post, replies: processThreadReplies(thread) };
	const signedIn = rpc === undefined ? atCuteState.peek()?.rpc : rpc;
	if (signedIn) return processed;
	const [visible] = publicThreads([processed]);
	if (!visible) throw new SignedInOnlyError();
	return visible;
}
