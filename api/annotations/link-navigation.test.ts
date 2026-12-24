import { afterEach, expect, test } from 'bun:test';
import { followReaderLink } from '../../henry-ink/reader/link-navigation';

const original = globalThis.window;
afterEach(() => { globalThis.window = original; });

function follow(href: string, url = 'https://essay.example/one') {
  const went: string[] = [];
  globalThis.window = { location: { origin: 'https://henry.ink', get hash() { return ''; }, set hash(value: string) { went.push(`hash ${value}`); } },
    open: (to: string) => { went.push(`tab ${to}`); return null; } } as unknown as typeof window;
  const link = { getAttribute: () => href, target: '' };
  followReaderLink({ target: { closest: () => link }, preventDefault() {} } as unknown as MouseEvent,
    { doc: { getElementById: () => null, getElementsByName: () => [] } as unknown as Document, url, route: path => { went.push(`reader ${path}`); } });
  return went;
}

test.each([
  ['https://bsky.app/profile/a.test/post/1', 'tab https://bsky.app/profile/a.test/post/1'],
  ['https://x.com/someone/status/1#m', 'tab https://x.com/someone/status/1#m'],
  ['https://mobile.twitter.com/someone', 'tab https://mobile.twitter.com/someone'],
  ['https://www.are.na/someone/shelf', 'tab https://www.are.na/someone/shelf'],
  ['https://www.are.na/editorial/an-essay', 'reader /www.are.na/editorial/an-essay'],
  ['https://netflix.example/x.com', 'reader /netflix.example/x.com'],
  ['https://notx.com/a', 'reader /notx.com/a'],
  ['/two', 'reader /essay.example/two'],
])('%s opens as: %s', (href, expected) => {
  expect(follow(href)).toEqual([expected]);
});

test('a page of such a site opened in the reader keeps its own section links', () => {
  expect(follow('#notes', 'https://www.are.na/someone/shelf')).toEqual(['hash #notes']);
});
