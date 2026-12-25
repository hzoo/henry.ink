interface Draft { quote: string | null; text: string }

/** Unsent writing, kept until it is posted, its author signs out, or the page closes. The latest is last. */
const drafts = new Map<string, Draft & { url: string }>();
const key = (url: string, quote: string | null) => JSON.stringify([url, quote]);

export function saveDraft(url: string, quote: string | null, text: string): void {
  drafts.delete(key(url, quote));
  if (text.trim()) drafts.set(key(url, quote), { url, quote, text });
}

/** Forgets writing once it is sent, unless it has been changed since. */
export function sentDraft(url: string, quote: string | null, text: string): void {
  if (drafts.get(key(url, quote))?.text === text) drafts.delete(key(url, quote));
}

/** The unsent text for this passage, or the page's latest when no passage is chosen. */
export function findDraft(url: string, quote: string | null): Draft | undefined {
  if (quote) return drafts.get(key(url, quote));
  return drafts.get(key(url, null)) ?? [...drafts.values()].findLast(draft => draft.url === url);
}

export const clearDrafts = () => drafts.clear();
