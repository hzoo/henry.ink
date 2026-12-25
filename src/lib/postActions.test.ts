import { expect, spyOn, test } from 'bun:test';
import { Client } from '@atcute/client';
import { QueryClient } from '@tanstack/react-query';
import type { AppBskyFeedDefs } from '@atcute/bluesky';
import type { AtCuteState } from '@/src/lib/oauth';
import { submitReply, unlikePost, deleteRepost, showOwnPost } from '@/src/lib/postActions';
import type { Thread } from '@/src/lib/threadUtils';
import { appPersister, queryClient, updatePostActionCache } from '@/src/lib/queryClient';

test('rejected writes reach draft error handling and optimistic rollback', async () => {
  const state = {
    agent: {}, session: { info: { sub: 'did:plc:test' } },
    rpc: new Client({ handler: async () => Response.json({ error: 'InvalidRecord' }, { status: 400 }) }),
  } as unknown as AtCuteState;
  await expect(submitReply({
    uri: 'at://did:plc:test/app.bsky.feed.post/parent', cid: 'parent',
    author: { did: 'did:plc:test', handle: 'reader.test' }, indexedAt: '2026-01-01T00:00:00Z',
    record: { $type: 'app.bsky.feed.post', text: 'Parent' },
  }, 'Keep this draft', state)).rejects.toThrow('InvalidRecord');
  await expect(unlikePost('at://did:plc:test/app.bsky.feed.like/like', state)).rejects.toThrow('InvalidRecord');
  await expect(deleteRepost('at://did:plc:test/app.bsky.feed.repost/repost', state)).rejects.toThrow('InvalidRecord');
});

test('successful actions survive cached navigation across lists and reply trees for their viewer only', () => {
  const client = new QueryClient();
  const persist = spyOn(appPersister, 'persistQueryByKey').mockResolvedValue();
  const did = 'did:plc:reader';
  const post: AppBskyFeedDefs.PostView = {
    uri: 'at://did:plc:author/app.bsky.feed.post/note', cid: 'note',
    author: { did: 'did:plc:author', handle: 'author.test' }, indexedAt: '2026-01-01T00:00:00Z',
    record: { $type: 'app.bsky.feed.post', text: 'Note' }, likeCount: 4, repostCount: 2,
    viewer: { threadMuted: true },
  };
  const other = { ...post, uri: 'at://did:plc:author/app.bsky.feed.post/other' } as AppBskyFeedDefs.PostView;
  const postsKey = ['posts', 'https://example.com', did];
  const feedKey = ['authorFeed', 'author.test', did];
  const threadKey = ['thread', other.uri, did];
  const otherViewerKey = ['posts', 'https://example.com', 'did:plc:other'];
  const anonymousKey = ['posts', 'https://example.com', null];
  const unrelatedKey = ['posts', 'https://other.example', did];
  client.setQueryData(postsKey, [post, other]);
  client.setQueryData(feedKey, { cursor: 'next-page', feed: [{ post, reason: { $type: 'test' } }] });
  client.setQueryData(threadKey, { post: other, replies: [{ post }] });
  client.setQueryData(otherViewerKey, [post]);
  client.setQueryData(anonymousKey, [post]);
  client.setQueryData(unrelatedKey, [other]);
  const unrelatedError = new Error('Earlier search failed');
  client.getQueryCache().find({ queryKey: unrelatedKey })!.setState({ dataUpdatedAt: 42, status: 'error', error: unrelatedError });
  const read = () => [
    client.getQueryData<AppBskyFeedDefs.PostView[]>(postsKey)![0],
    client.getQueryData<{ feed: { post: AppBskyFeedDefs.PostView }[] }>(feedKey)!.feed[0].post,
    client.getQueryData<{ replies: { post: AppBskyFeedDefs.PostView }[] }>(threadKey)!.replies[0].post,
  ];
  try {
    const like = 'at://did:plc:reader/app.bsky.feed.like/like';
    const repost = 'at://did:plc:reader/app.bsky.feed.repost/repost';
    updatePostActionCache(client, did, post.uri, 'like', like);
    client.getQueryCache().find({ queryKey: postsKey })!.setState({ dataUpdatedAt: 100 });
    updatePostActionCache(client, did, post.uri, 'like', like);
    expect(client.getQueryState(postsKey)?.dataUpdatedAt).toBe(100);
    updatePostActionCache(client, did, post.uri, 'repost', repost);
    for (const cached of read()) {
      expect(cached.likeCount).toBe(5);
      expect(cached.repostCount).toBe(3);
      expect(cached.viewer).toEqual({ threadMuted: true, like, repost });
    }
    expect(client.getQueryData(feedKey)).toMatchObject({ cursor: 'next-page', feed: [{ reason: { $type: 'test' } }] });
    expect(client.getQueryData<AppBskyFeedDefs.PostView[]>(postsKey)![1]).toBe(other);
    expect(client.getQueryData<AppBskyFeedDefs.PostView[]>(otherViewerKey)).toEqual([post]);
    expect(client.getQueryData<AppBskyFeedDefs.PostView[]>(anonymousKey)).toEqual([post]);
    expect(client.getQueryData<AppBskyFeedDefs.PostView[]>(unrelatedKey)).toEqual([other]);
    expect(client.getQueryState(unrelatedKey)).toMatchObject({ dataUpdatedAt: 42, status: 'error', error: unrelatedError });
    expect(persist.mock.calls).toHaveLength(6); // Three changed queries, not repeated/no-op updates.
    expect(persist.mock.calls.every(([key]) => [postsKey, feedKey, threadKey].some(expected => JSON.stringify(key) === JSON.stringify(expected)))).toBe(true);
    updatePostActionCache(client, did, post.uri, 'like');
    updatePostActionCache(client, did, post.uri, 'repost');
    for (const cached of read()) {
      expect(cached.likeCount).toBe(4);
      expect(cached.repostCount).toBe(2);
      expect(cached.viewer?.like).toBeUndefined();
      expect(cached.viewer?.repost).toBeUndefined();
    }
  } finally {
    persist.mockRestore();
    client.clear();
  }
});

test('a posted reply shows under its parent at any depth without a refetch', async () => {
  const persist = spyOn(appPersister, 'persistQueryByKey').mockResolvedValue();
  const did = 'did:plc:replier';
  const note = (rkey: string, replyCount = 0): AppBskyFeedDefs.PostView => ({
    uri: `at://did:plc:author/app.bsky.feed.post/${rkey}`, cid: rkey, replyCount,
    author: { did: 'did:plc:author', handle: 'author.test' }, indexedAt: '2026-01-01T00:00:00Z',
    record: { $type: 'app.bsky.feed.post', text: rkey },
  });
  const root = note('root', 1);
  const nested: AppBskyFeedDefs.PostView = { ...note('nested', 0), record: {
    $type: 'app.bsky.feed.post', text: 'nested', createdAt: '2026-01-01T00:00:00Z',
    reply: { root: { uri: root.uri, cid: root.cid }, parent: { uri: root.uri, cid: root.cid } },
  } };
  const listed = note('listed', 3);
  const threadKey = ['thread', root.uri, did];
  const postsKey = ['posts', 'https://example.com', did];
  queryClient.setQueryData(threadKey, { post: root, replies: [{ post: nested }] });
  queryClient.setQueryData(postsKey, [root, listed]);
  let created = 0;
  const state = {
    agent: {}, session: { info: { sub: did } },
    rpc: new Client({ handler: async () => Response.json({ uri: `at://${did}/app.bsky.feed.post/mine${++created}`, cid: `mine${created}` }) }),
  } as unknown as AtCuteState;
  const thread = (uri: string) => queryClient.getQueryData<Thread>(['thread', uri, did])!;
  try {
    await submitReply(nested, 'Under a reply', state);
    const inRoot = thread(root.uri).replies![0];
    expect(inRoot.post.replyCount).toBe(1);
    expect(inRoot.replies!.map(reply => (reply.post.record as { text: string }).text)).toEqual(['Under a reply']);
    expect(inRoot.replies![0].post.author.did).toBe(did);

    await submitReply(listed, 'To a collapsed post', state);
    expect(queryClient.getQueryData<AppBskyFeedDefs.PostView[]>(postsKey)![1].replyCount).toBe(4);
    expect(thread(listed.uri).post.replyCount).toBe(4);
    expect(thread(listed.uri).replies).toHaveLength(1);
    expect(queryClient.getQueryState(['thread', listed.uri, did])!.dataUpdatedAt).toBe(0);
  } finally {
    persist.mockRestore();
    queryClient.clear();
  }
});

test('a posted comment joins the list for its page only', () => {
  const persist = spyOn(appPersister, 'persistQueryByKey').mockResolvedValue();
  const did = 'did:plc:commenter';
  const state = { session: { info: { sub: did } } } as unknown as AtCuteState;
  queryClient.setQueryData(['posts', 'https://example.com', did], []);
  queryClient.setQueryData(['posts', 'https://example.com', null], []);
  try {
    showOwnPost(state, { uri: `at://${did}/app.bsky.feed.post/c`, cid: 'c' }, {
      $type: 'app.bsky.feed.post', text: 'Comment', createdAt: '2026-01-01T00:00:00Z',
      embed: { $type: 'app.bsky.embed.external', external: { uri: 'https://example.com', title: 'Example', description: '' } },
    }, { pageUrl: 'https://example.com' });
    expect(queryClient.getQueryData<AppBskyFeedDefs.PostView[]>(['posts', 'https://example.com', did])).toMatchObject(
      [{ cid: 'c', embed: { $type: 'app.bsky.embed.external#view' } }]);
    expect(queryClient.getQueryData<AppBskyFeedDefs.PostView[]>(['posts', 'https://example.com', null])).toEqual([]);
  } finally {
    persist.mockRestore();
    queryClient.clear();
  }
});

test('a fetch under way when the viewer posts cannot take the post away', async () => {
  const persist = spyOn(appPersister, 'persistQueryByKey').mockResolvedValue();
  const did = 'did:plc:writer';
  const state = { session: { info: { sub: did } } } as unknown as AtCuteState;
  const record = { $type: 'app.bsky.feed.post' as const, text: 'Mine', createdAt: '2026-01-01T00:00:00Z' };
  const post = (rkey: string): AppBskyFeedDefs.PostView => ({
    uri: `at://did:plc:author/app.bsky.feed.post/${rkey}`, cid: rkey, author: { did: 'did:plc:author', handle: 'author.test' },
    indexedAt: '2026-01-01T00:00:00Z', replyCount: 0, record: { ...record, text: rkey },
  });
  const under = <T>(key: unknown[], initial: T | undefined) => {
    if (initial) queryClient.setQueryData(key, initial);
    let answer!: (value: T) => void;
    const fetching = queryClient.fetchQuery({ queryKey: key, staleTime: 0, persister: undefined,
      queryFn: () => new Promise<T>(resolve => { answer = resolve; }) });
    return async (value: T) => { answer(value); await fetching; await Bun.sleep(5); };
  };
  const uris = (key: unknown[]) => queryClient.getQueryData<AppBskyFeedDefs.PostView[]>(key)?.map(item => item.uri);
  const mine = `at://${did}/app.bsky.feed.post/mine` as const;
  try {
    for (const initial of [[post('old')], undefined]) {
      const key = ['posts', `https://example.com/${initial ? 'loaded' : 'first'}`, did];
      const land = under(key, initial);
      await Bun.sleep(0);
      showOwnPost(state, { uri: mine, cid: 'mine' }, record, { pageUrl: key[1] as string });
      expect(uris(key)).toEqual(initial ? [mine, initial[0].uri] : undefined);
      await land([post('new')]);
      expect(uris(key)).toEqual([mine, post('new').uri]);
      expect(queryClient.getQueryState(key)?.fetchStatus).toBe('idle');
    }
    const parent = post('parent');
    const key = ['thread', parent.uri, did];
    const land = under<Thread>(key, { post: parent, replies: [] });
    await Bun.sleep(0);
    showOwnPost(state, { uri: mine, cid: 'mine' }, record, { parent });
    await land({ post: parent, replies: [] });
    expect(queryClient.getQueryData<Thread>(key)?.replies?.map(reply => reply.post.uri)).toEqual([mine]);
  } finally {
    persist.mockRestore();
    queryClient.clear();
  }
});
