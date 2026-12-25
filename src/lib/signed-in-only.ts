import type { AppBskyFeedDefs } from '@atcute/bluesky';

type Labelled = { labels?: readonly { val: string }[] };

export function isSignedInOnly(author: Labelled | undefined): boolean {
  return !!author?.labels?.some(label => label.val === '!no-unauthenticated');
}

function withoutHiddenQuotes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutHiddenQuotes);
  if (!value || typeof value !== 'object') return value;
  const view = value as Record<string, unknown>;
  if (view.$type === 'app.bsky.embed.record#viewRecord' && isSignedInOnly(view.author as Labelled | undefined)) {
    return { $type: 'app.bsky.embed.record#viewNotFound', notFound: true, uri: view.uri };
  }
  return Object.fromEntries(Object.entries(view).map(([key, child]) => [key, withoutHiddenQuotes(child)]));
}

export function publicPosts(posts: readonly AppBskyFeedDefs.PostView[]): AppBskyFeedDefs.PostView[] {
  return posts.filter(post => !isSignedInOnly(post.author))
    .map(post => post.embed ? { ...post, embed: withoutHiddenQuotes(post.embed) as AppBskyFeedDefs.PostView['embed'] } : post);
}
