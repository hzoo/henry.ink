import { afterAll, expect, spyOn, test } from 'bun:test';
import { Client } from '@atcute/client';
import type { Thread } from '@/src/lib/threadUtils';

let answers: Record<string, unknown> = {};
const handler = async (path: string) => Response.json(answers[new URL(path, 'https://api.test').pathname.split('.').pop()!] ?? answers.search);
// The anonymous Bluesky client keeps the fetch it finds when its module loads.
const network = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(
  (input: Parameters<typeof globalThis.fetch>[0]) => handler(input instanceof Request ? input.url : String(input)),
  { preconnect: globalThis.fetch.preconnect }));
afterAll(() => network.mockRestore());
const { getAuthorFeed, getProfile, searchBskyPosts, SignedInOnlyError } = await import('@/src/lib/bsky');
const { fetchProcessedThread } = await import('@/src/lib/threadUtils');

function serve(next: Record<string, unknown>) {
  answers = next;
  return new Client({ handler });
}

const author = (hidden: boolean) => ({ did: 'did:plc:test', handle: 'reader.test', labels: hidden ? [{ val: '!no-unauthenticated' }] : [] });
const post = (id: string, hidden = false, embed?: object) => ({ uri: `at://did:plc:test/app.bsky.feed.post/${id}`, cid: id,
  author: author(hidden), record: { text: id }, indexedAt: '2026-01-01T00:00:00Z', embed });
const quoting = (hidden: boolean) => ({ $type: 'app.bsky.embed.recordWithMedia#view', media: { $type: 'app.bsky.embed.images#view', images: [] },
  record: { record: { $type: 'app.bsky.embed.record#viewRecord', uri: 'at://quoted', author: author(hidden), value: { text: 'quoted words' } } } });
const node = (item: object, replies: object[] = []) => ({ $type: 'app.bsky.feed.defs#threadViewPost', post: item, replies });
const ids = (posts: { uri: string }[] | undefined) => posts?.map(item => item.uri.split('/').pop());
const threadIds = (thread: Thread): unknown => [ids([thread.post])![0], ...(thread.replies ?? []).map(threadIds)];

const page = 'https://example.com/article';

test('search and author feeds leave out signed-in-only authors for signed-out readers alone', async () => {
  const posts = [post('open'), post('hidden', true)];
  const rpc = serve({ search: { posts }, searchPosts: { posts }, getAuthorFeed: { feed: posts.map(item => ({ post: item })) } });
  expect(ids(await searchBskyPosts(page, { rpc: null }))).toEqual(['open']);
  expect(ids(await searchBskyPosts(page, { rpc }))).toEqual(['open', 'hidden']);
  expect(ids((await getAuthorFeed('reader.test', { rpc: null }))?.feed.map(item => item.post))).toEqual(['open']);
  expect((await getAuthorFeed('reader.test', { rpc }))?.feed).toHaveLength(2);
});

test('a thread drops a signed-in-only reply with everything under it', async () => {
  const thread = node(post('root'), [node(post('hidden', true), [node(post('under'))]), node(post('open'), [node(post('deep-hidden', true)), node(post('deep'))])]);
  const rpc = serve({ getPostThread: { thread } });
  expect(threadIds(await fetchProcessedThread('at://root', undefined, null))).toEqual(['root', ['open', ['deep']]]);
  expect(threadIds(await fetchProcessedThread('at://root', undefined, rpc))).toEqual(['root', ['hidden', ['under']], ['open', ['deep-hidden'], ['deep']]]);
});

test('a signed-in-only thread or profile says so to signed-out readers', async () => {
  const rpc = serve({ getPostThread: { thread: node(post('hidden', true)) }, getProfile: author(true) });
  await expect(fetchProcessedThread('at://hidden', undefined, null)).rejects.toBeInstanceOf(SignedInOnlyError);
  await expect(getProfile('reader.test', { rpc: null })).rejects.toBeInstanceOf(SignedInOnlyError);
  expect((await getProfile('reader.test', { rpc }))?.handle).toBe('reader.test');
});

test('an open post keeps its place but not the signed-in-only post it quotes', async () => {
  serve({ search: { posts: [post('quotes-hidden', false, quoting(true)), post('quotes-open', false, quoting(false))] } });
  const [hidden, open] = (await searchBskyPosts(page, { rpc: null }))!;
  expect(JSON.stringify(hidden)).not.toContain('quoted words');
  expect(JSON.stringify(hidden)).toContain('viewNotFound');
  expect(JSON.stringify(open)).toContain('quoted words');
});
