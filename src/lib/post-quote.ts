import type { AppBskyFeedPost } from '@atcute/bluesky';

type Facets = NonNullable<AppBskyFeedPost.Main['facets']>;

export interface PostParts { quote: string; text: string; facets: Facets }

const encoder = new TextEncoder();

/** Separates the passage a post opens with from what its author says about it. */
export function postParts(record: AppBskyFeedPost.Main | null): PostParts {
  const text = record?.text ?? '';
  const facets = record?.facets ?? [];
  const opening = /^(?:[ \t]*>(?=[\s"'“‘\p{L}])[^\n]*(?:\n\s*|$))+/u.exec(text)?.[0];
  if (!opening) return { quote: '', text, facets };
  const end = opening.length + /^\s*/.exec(text.slice(opening.length))![0].length;
  const offset = encoder.encode(text.slice(0, end)).length;
  const quoted = opening.split('\n').map(line => line.replace(/^\s*>\s?/, '')).join('\n').trim();
  if (!quoted || facets.some(facet => facet.index.byteStart < offset)) return { quote: '', text, facets };

  const whole = (record as { _annotation?: { quote?: unknown } })._annotation?.quote;
  const shortened = quoted.length > 3 && quoted.endsWith('...') && typeof whole === 'string' && whole.startsWith(quoted.slice(0, -3));
  return {
    quote: shortened ? whole : quoted,
    text: text.slice(end),
    facets: facets.map(facet => ({ ...facet, index: { ...facet.index,
      byteStart: facet.index.byteStart - offset, byteEnd: facet.index.byteEnd - offset } })),
  };
}
