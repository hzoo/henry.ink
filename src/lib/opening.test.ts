import { expect, test } from 'bun:test';
import { openingName } from '@/src/lib/opening';

test('names a page from its address, or by its site when the address has no words', () => {
  const names: [string, string, string][] = [
    ['https://www.noemamag.com/we-need-to-rewild-the-internet/', 'We need to rewild the internet', 'noemamag.com'],
    ['https://nee.lv/2021/02/28/How-I-cut-GTA-Online-loading-times-by-70/', 'How I cut GTA Online loading times by 70', 'nee.lv'],
    ['https://example.com/posts/2024-12-31-a-good-year.html?x=1', 'A good year', 'example.com'],
    ['https://medium.com/@a/why-we-write-3f9a1c2b7d10', 'Why we write', 'medium.com'],
    ['https://example.com/essays/on-reading/index.html', 'On reading', 'example.com'],
    ['https://en.wikipedia.org/wiki/Caf%C3%A9_society', 'Café society', 'en.wikipedia.org'],
    ['https://paulgraham.com/greatwork.html', 'paulgraham.com', ''],
    ['https://craigmod.com/ridgeline/176/', 'craigmod.com', ''],
    ['https://example.com/3fa85f64-5717-4562-b3fc-2c963f66afa6', 'example.com', ''],
    ['https://example.com/%E0%A4%A', 'example.com', ''],
    ['https://example.com/', 'example.com', ''],
  ];
  for (const [url, name, site] of names) expect([url, openingName(url)]).toEqual([url, { name, site }]);
});
