import { expect, test } from 'bun:test';
import { findDraft, saveDraft } from '@/src/lib/drafts';

test('unsent writing comes back for its own page and passage', () => {
  saveDraft('a', 'first', 'about first');
  saveDraft('a', 'second', 'about second');
  saveDraft('b', null, 'elsewhere');
  expect(findDraft('a', 'first')?.text).toBe('about first');
  expect(findDraft('a', 'third')).toBeUndefined();
  expect(findDraft('a', null)).toEqual({ quote: 'second', text: 'about second' });
  saveDraft('a', 'second', ' ');
  expect(findDraft('a', null)).toEqual({ quote: 'first', text: 'about first' });
});
