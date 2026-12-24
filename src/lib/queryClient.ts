import { QueryClient, type Query } from "@tanstack/react-query";
import { experimental_createQueryPersister, type PersistedQuery } from "@tanstack/react-query-persist-client";
import { openDB, type IDBPDatabase } from 'idb';
import type { AppBskyFeedDefs } from '@atcute/bluesky';
import type { ResourceUri } from '@atcute/lexicons';
import type { Thread } from '@/src/lib/threadUtils';

const DB_NAME = 'bsky-search';
const STORE_NAME = 'queries';
const VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
	if (dbPromise) return dbPromise;

	dbPromise = openDB(DB_NAME, VERSION, {
		upgrade(db) {
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME);
			}
		},
		blocked() {
			console.warn('[IDB] open blocked: another connection is holding the DB');
		},
		blocking() {
			console.warn('[IDB] blocking a future version');
		},
		terminated() {
			console.warn('[IDB] connection terminated');
			dbPromise = null;
		},
	});

	return dbPromise;
}

const storage = {
	async getItem(key: string): Promise<PersistedQuery | undefined> {
		try {
			const db = await getDb();
			return db.get(STORE_NAME, key);
		} catch (err) {
			console.warn('[IDB] getItem failed:', err);
			return undefined;
		}
	},

	async setItem(key: string, value: PersistedQuery): Promise<void> {
		try {
			const db = await getDb();
			await db.put(STORE_NAME, value, key);
		} catch (err) {
			console.warn('[IDB] setItem failed:', err);
		}
	},

	async removeItem(key: string): Promise<void> {
		try {
			const db = await getDb();
			await db.delete(STORE_NAME, key);
		} catch (err) {
			console.warn('[IDB] removeItem failed:', err);
		}
	},

	async entries(): Promise<Array<[string, PersistedQuery]>> {
		try {
			const { store } = (await getDb()).transaction(STORE_NAME);
			const [keys, values] = await Promise.all([store.getAllKeys(), store.getAll()]);
			return keys.map((key, index) => [key as string, values[index]]);
		} catch (err) {
			console.warn('[IDB] entries failed:', err);
			return [];
		}
	},
};

const FIFTEEN_MINUTES_MS = 1000 * 60 * 15;
const ONE_DAY_MS = 1000 * 60 * 60 * 24;

export const appPersister = experimental_createQueryPersister<PersistedQuery>({
	storage,
	prefix: "bsky-search",
	buster: "signed-in-only",
	maxAge: ONE_DAY_MS,
	serialize: d => d,
	deserialize: d => d,
});

// Entries are otherwise only removed when their page is opened again.
if (typeof indexedDB !== 'undefined') {
	const sweep = () => void appPersister.persisterGc().catch(err => console.warn('[IDB] sweep failed:', err));
	if (typeof requestIdleCallback === 'function') requestIdleCallback(sweep);
	else setTimeout(sweep, 5_000);
}

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			retry: 0,
			gcTime: ONE_DAY_MS,
			staleTime: FIFTEEN_MINUTES_MS,
			persister: appPersister.persisterFn,
		},
	},
});

// Keep successful actions in the same viewer-owned data used after navigation.
export function updatePostActionCache(
	client: QueryClient,
	did: string,
	postUri: string,
	action: 'like' | 'repost',
	uri?: ResourceUri,
) {
	const count = action === 'like' ? 'likeCount' : 'repostCount';
	let changed = false;
	const updatePost = (post: AppBskyFeedDefs.PostView): AppBskyFeedDefs.PostView => {
		if (post.uri !== postUri || post.viewer?.[action] === uri) return post;
		changed = true;
		return {
			...post,
			[count]: Math.max(0, (post[count] ?? 0) + Number(!!uri) - Number(!!post.viewer?.[action])),
			viewer: { ...post.viewer, [action]: uri },
		};
	};
	const updateThread = (thread: Thread): Thread => ({
		...thread,
		post: updatePost(thread.post),
		...(thread.replies && { replies: thread.replies.map(updateThread) }),
	});

	for (const query of client.getQueryCache().findAll({
		predicate: query => query.queryKey[2] === did && ['posts', 'authorFeed', 'thread'].includes(query.queryKey[0] as string),
	})) {
		const previous = query.state.data;
		if (!previous) continue;
		changed = false;
		let next: unknown;
		if (query.queryKey[0] === 'posts') next = (previous as AppBskyFeedDefs.PostView[]).map(updatePost);
		else if (query.queryKey[0] === 'thread') next = updateThread(previous as Thread);
		else {
			const feed = previous as { feed: AppBskyFeedDefs.FeedViewPost[] };
			next = { ...feed, feed: feed.feed.map(item => ({ ...item, post: updatePost(item.post) })) };
		}
		if (changed) {
			client.setQueryData(query.queryKey, next);
			void appPersister.persistQueryByKey(query.queryKey, client);
		}
	}
}

// A fetch already under way answers from before the write, and replaces the data when it lands.
function applyNowAndAfterFetch(client: QueryClient, query: Query | undefined, apply: () => void) {
	apply();
	if (!query || query.state.fetchStatus === 'idle') return;
	const stop = client.getQueryCache().subscribe(event => {
		if (event.query !== query) return;
		if (event.type === 'removed') return stop();
		if (event.type !== 'updated' || query.state.fetchStatus !== 'idle') return;
		stop();
		apply();
	});
}

// Show the viewer's new post at once. Refetching instead can lose it: Bluesky indexes writes late.
export function addOwnPostCache(
	client: QueryClient,
	did: string,
	post: AppBskyFeedDefs.PostView,
	target: { parent: AppBskyFeedDefs.PostView } | { pageUrl: string },
) {
	const save = (queryKey: readonly unknown[], data: unknown) => {
		client.setQueryData(queryKey, data);
		void appPersister.persistQueryByKey([...queryKey], client);
	};
	if ('pageUrl' in target) {
		const key = ['posts', target.pageUrl, did];
		applyNowAndAfterFetch(client, client.getQueryCache().find({ queryKey: key }), () => {
			const posts = client.getQueryData<AppBskyFeedDefs.PostView[]>(key);
			if (posts && !posts.some(item => item.uri === post.uri)) save(key, [post, ...posts]);
		});
		return;
	}

	const { parent } = target;
	let changed = false;
	const bump = (item: AppBskyFeedDefs.PostView): AppBskyFeedDefs.PostView => {
		if (item.uri !== parent.uri) return item;
		changed = true;
		return { ...item, replyCount: (item.replyCount ?? 0) + 1 };
	};
	const addReply = (thread: Thread): Thread => {
		if (thread.post.uri !== parent.uri) {
			return thread.replies ? { ...thread, replies: thread.replies.map(addReply) } : thread;
		}
		if (thread.replies?.some(reply => reply.post.uri === post.uri)) return thread;
		// Unloaded replies stay unloaded, so the post's own thread query still fetches them.
		const replies = thread.replies ?? (thread.post.replyCount ? undefined : []);
		return { post: bump(thread.post), ...(replies && { replies: [{ post }, ...replies] }) };
	};

	for (const query of client.getQueryCache().findAll({
		predicate: query => query.queryKey[2] === did && ['posts', 'authorFeed', 'thread'].includes(query.queryKey[0] as string),
	})) {
		if (query.queryKey[0] === 'thread') {
			applyNowAndAfterFetch(client, query, () => {
				if (!query.state.data) return;
				changed = false;
				const next = addReply(query.state.data as Thread);
				if (changed) save(query.queryKey, next);
			});
			continue;
		}
		const previous = query.state.data;
		if (!previous) continue;
		changed = false;
		let next: unknown;
		if (query.queryKey[0] === 'posts') next = (previous as AppBskyFeedDefs.PostView[]).map(bump);
		else {
			const feed = previous as { feed: AppBskyFeedDefs.FeedViewPost[] };
			next = { ...feed, feed: feed.feed.map(item => ({ ...item, post: bump(item.post) })) };
		}
		if (changed) save(query.queryKey, next);
	}

	const key = ['thread', parent.uri, did];
	if (client.getQueryData(key)) return;
	const thread: Thread = { post: { ...parent, replyCount: (parent.replyCount ?? 0) + 1 }, replies: [{ post }] };
	// With other replies still unfetched, this is marked stale so expanding loads them.
	if (parent.replyCount) client.setQueryData(key, thread, { updatedAt: 0 });
	else save(key, thread);
}
