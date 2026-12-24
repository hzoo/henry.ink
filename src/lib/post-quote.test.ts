import { expect, test } from 'bun:test';
import { postParts } from '@/src/lib/post-quote';

const bytes = (text: string) => new TextEncoder().encode(text).length;
const record = (text: string, linked?: string, more = {}) => ({
  $type: 'app.bsky.feed.post' as const, createdAt: '2026-01-01T00:00:00Z' as const, text, ...more,
  ...(linked && { facets: [{ index: { byteStart: bytes(text.slice(0, text.indexOf(linked))), byteEnd: bytes(text.slice(0, text.indexOf(linked) + linked.length)) }, features: [{ $type: 'app.bsky.richtext.facet#link' as const, uri: 'https://a.example' as const }] }] }),
});

test('a leading passage is separated and links keep their place', () => {
  const parts = postParts(record('> Café au lait\n> second line\n\nI like 🙂 this link', 'link'));
  expect(parts.quote).toBe('Café au lait\nsecond line');
  expect(parts.text).toBe('I like 🙂 this link');
  expect(postParts(record('> one\n\n> two\n\nboth'))).toMatchObject({ quote: 'one\n\ntwo', text: 'both' });
  const [{ index }] = parts.facets;
  expect(new TextDecoder().decode(new TextEncoder().encode(parts.text).slice(index.byteStart, index.byteEnd))).toBe('link');
});

test('nothing an author wrote is lost', () => {
  for (const text of ['plain', 'a > b', '>', '>= 3 required', '>50% of this is wrong', '>:(', 'said:\n> later quote', '']) expect(postParts(record(text))).toMatchObject({ quote: '', text });
  const linked = record('> see link here\n\nyes', 'link');
  expect(postParts(linked)).toMatchObject({ quote: '', text: linked.text });
  expect(postParts(null)).toMatchObject({ quote: '', text: '' });
});

test('a shortened passage is shown whole only when the post carries the rest of it', () => {
  const _annotation = { quote: 'One long passage that goes on' };
  expect(postParts(record('> One long...\n\nyes', undefined, { _annotation })).quote).toBe(_annotation.quote);
  expect(postParts(record('> ...\n\nyes', undefined, { _annotation })).quote).toBe('...');
  expect(postParts(record('> Another...\n\nyes', undefined, { _annotation })).quote).toBe('Another...');
});
