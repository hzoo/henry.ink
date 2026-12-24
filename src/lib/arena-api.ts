import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { apiBase } from '@/src/lib/api-url';
import type { ArenaLookupPage } from '@/src/lib/arena-types';

export const arenaQueryKey = (url: string) => ['arena-url', url] as const;

// The API shares one copy of each lookup with every reader. An explicit refresh
// asks it to look again instead of returning that copy.
const refreshing = new Set<string>();

export async function lookupArenaUrl(url: string, page: number, signal?: AbortSignal): Promise<ArenaLookupPage> {
  const target = new URL('/api/arena/lookup', apiBase);
  target.searchParams.set('url', url);
  target.searchParams.set('page', String(page));
  if (refreshing.has(url)) target.searchParams.set('refresh', '1');
  // Longer than the API's own Are.na deadline, so its answer arrives first.
  const timeout = AbortSignal.timeout(20_000);
  const response = await fetch(target, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error('Couldn’t load Are.na saves.');
  return response.json();
}

export async function refreshArenaUrl(client: QueryClient, url: string): Promise<void> {
  // Each page asks Are.na again, so start over from the first instead of spending the whole allowance.
  const queryKey = arenaQueryKey(url);
  const loaded = client.getQueryData<InfiniteData<ArenaLookupPage>>(queryKey);
  client.setQueryData<InfiniteData<ArenaLookupPage>>(queryKey, data => data && {
    pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1),
  });
  const query = client.getQueryCache().find({ queryKey });
  const answered = query?.state.dataUpdateCount;
  refreshing.add(url);
  try { await client.invalidateQueries({ queryKey }); }
  finally { refreshing.delete(url); }
  if (loaded && query?.state.dataUpdateCount === answered) query?.setState({ data: loaded });
}
