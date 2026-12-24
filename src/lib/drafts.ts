/** Unsent writing, kept until it is posted or the page closes. The latest is last. */
const drafts = new Map<string, { quote: string | null; text: string }>();
const key = (url: string, quote: string | null) => JSON.stringify([url, quote]);

export function saveDraft(url: string, quote: string | null, text: string): void {
  drafts.delete(key(url, quote));
  if (text.trim()) drafts.set(key(url, quote), { quote, text });
}

/** The unsent text for this passage, or the page's latest when no passage is chosen. */
export function findDraft(url: string, quote: string | null): { quote: string | null; text: string } | undefined {
  if (quote) return drafts.get(key(url, quote));
  return [...drafts].findLast(([id]) => JSON.parse(id)[0] === url)?.[1];
}
