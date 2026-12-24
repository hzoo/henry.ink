import { expect, test } from 'bun:test';
import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { arenaQueryKey, lookupArenaUrl, refreshArenaUrl } from '@/src/lib/arena-api';

test('refreshing a long list asks Are.na for its first page only, and loses nothing when it fails or is cancelled', async () => {
  const nativeFetch = globalThis.fetch;
  const requests: string[] = [];
  let offline = false;
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
    const { searchParams } = new URL(String(input));
    if (offline) throw new TypeError('offline');
    requests.push(`${searchParams.get('page')}${searchParams.has('refresh') ? ' refresh' : ''}`);
    return Response.json({ blocks: [], nextPage: Number(searchParams.get('page')) + 1 });
  }, { preconnect: nativeFetch.preconnect });
  const url = 'https://source.example/popular';
  const client = new QueryClient();
  const list = new InfiniteQueryObserver(client, {
    queryKey: arenaQueryKey(url), initialPageParam: 1, staleTime: Infinity, retry: false,
    queryFn: ({ pageParam, signal }) => lookupArenaUrl(url, pageParam, signal),
    getNextPageParam: page => page.nextPage ?? undefined,
  });
  const stop = list.subscribe(() => {});
  try {
    await list.refetch();
    for (let page = 2; page <= 8; page++) await list.fetchNextPage();
    expect(list.getCurrentResult().data?.pages).toHaveLength(8);
    offline = true;
    await refreshArenaUrl(client, url);
    expect(list.getCurrentResult().isError).toBe(true);
    expect(list.getCurrentResult().data?.pages).toHaveLength(8);
    offline = false;
    const cancelled = refreshArenaUrl(client, url);
    await client.cancelQueries({ queryKey: arenaQueryKey(url) });
    await cancelled;
    expect(list.getCurrentResult().data?.pages).toHaveLength(8);
    requests.length = 0;
    await refreshArenaUrl(client, url);
    expect(requests).toEqual(['1 refresh']);
    expect(list.getCurrentResult()).toMatchObject({ isError: false, hasNextPage: true });
  } finally {
    stop();
    client.clear();
    globalThis.fetch = nativeFetch;
  }
});
