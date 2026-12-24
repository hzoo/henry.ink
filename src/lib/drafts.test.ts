import { expect, test } from 'bun:test';
import { clearDrafts, findDraft, saveDraft, sentDraft } from '@/src/lib/drafts';

test('unsent writing comes back for its own page and passage', () => {
  saveDraft('a', 'first', 'about first');
  saveDraft('a', 'second', 'about second');
  saveDraft('b', null, 'elsewhere');
  expect(findDraft('a', 'first')?.text).toBe('about first');
  expect(findDraft('a', 'third')).toBeUndefined();
  expect(findDraft('a', null)).toMatchObject({ quote: 'second', text: 'about second' });
  saveDraft('a', 'second', ' ');
  expect(findDraft('a', null)).toMatchObject({ quote: 'first', text: 'about first' });
  saveDraft('a', null, 'the page');
  saveDraft('a', 'second', 'again');
  expect(findDraft('a', null)?.text).toBe('the page');
  sentDraft('a', null, 'an earlier version');
  expect(findDraft('a', null)?.text).toBe('the page');
  sentDraft('a', null, 'the page');
  expect(findDraft('a', null)?.text).toBe('again');
  clearDrafts();
  expect(findDraft('a', null)).toBeUndefined();
});
