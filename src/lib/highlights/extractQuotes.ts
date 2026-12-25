import type { AppBskyFeedDefs } from "@atcute/bluesky";
import type { QuotingPost } from "@/src/lib/annotations/passages";

export function postText(post: AppBskyFeedDefs.PostView): string {
	const { text } = post.record as { text?: unknown };
	return typeof text === "string" ? text : "";
}

export function quotingPost(post: AppBskyFeedDefs.PostView, titles: string[]): QuotingPost {
	const view = post.embed?.$type === "app.bsky.embed.recordWithMedia#view" ? post.embed.media : post.embed;
	const card = view?.$type === "app.bsky.embed.external#view" ? view.external : undefined;
	return {
		text: postText(post),
		marked: extractQuotes(post),
		titles: card?.title ? [...titles, card.title] : titles,
		blurbs: card?.description ? [card.description] : [],
	};
}

/**
 * Extract quoted text from a Bluesky post
 * Looks for text starting with >, *, or " following Unclutter's approach
 * Also supports "Name: 'quote'" format
 */
export function extractQuotes(post: AppBskyFeedDefs.PostView): string[] {
	const record = post.record;
	if (!record || typeof record !== 'object') return [];
	const text = 'text' in record && typeof record.text === 'string' ? record.text : '';
	const annotation = '_annotation' in record ? record._annotation : undefined;
	const annotatedQuote = annotation && typeof annotation === 'object' && 'quote' in annotation ? annotation.quote : undefined;
	
	// First check if we have the original quote stored in _annotation
	if (typeof annotatedQuote === 'string' && annotatedQuote) {
		return [annotatedQuote];
	}
	
	if (!text) {
		return [];
	}

	const quotes: string[] = [];
	const lines = text.split("\n");

	for (const line of lines) {
		const trimmed = line.trim();

		// Check for quote patterns
		if (trimmed.startsWith(">")) {
			// Remove > and any following whitespace
			const quote = trimmed.substring(1).trim();
			if (quote.length > 10) {
				// Only meaningful quotes
				quotes.push(quote);
			}
		} else if (trimmed.startsWith("*") && trimmed.endsWith("*") && trimmed.length > 2) {
			// Remove surrounding * (markdown italic syntax)
			const quote = trimmed.substring(1, trimmed.length - 1).trim();
			if (quote.length > 10) {
				quotes.push(quote);
			}
		} else if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
			// Remove surrounding quotes
			const quote = trimmed.substring(1, trimmed.length - 1).trim();
			if (quote.length > 10) {
				quotes.push(quote);
			}
		}
	}

	// Also check for "Name: 'quote'" pattern in the full text
	const nameQuoteMatches = extractNameColonQuotes(text);
	quotes.push(...nameQuoteMatches);

	return quotes;
}

/**
 * Extract quotes in "Name: 'quote'" format
 * Simple heuristic: look for colon followed by quoted text
 */
function extractNameColonQuotes(text: string): string[] {
	const quotes: string[] = [];

	// Normalize smart quotes to regular quotes (both left and right)
	const normalizedText = text.replace(/[\u201C\u201D]/g, '"');

	// Find all quoted text - much simpler approach
	const quoteMatches = normalizedText.match(/"([^"]{10,})"/g);

	if (!quoteMatches) return quotes;

	for (const quoteMatch of quoteMatches) {
		// Remove the quote marks
		const quote = quoteMatch.slice(1, -1).trim();

		// Find the position of this quote in the normalized text
		const quoteIndex = normalizedText.indexOf(quoteMatch);

		// Look backwards from the quote to find a colon
		const beforeQuote = normalizedText.substring(0, quoteIndex);
		const colonMatch = beforeQuote.match(/([A-Z][A-Za-z\s.'-]{2,40}):\s*$/);

		if (colonMatch) {
			const name = colonMatch[1].trim();

			// Simple validation: name should be reasonable and quote should be substantial
			if (
				name.length >= 3 &&
				name.length <= 40 &&
				quote.length >= 30 &&
				quote.length <= 1000 &&
				!name.toLowerCase().includes("http")
			) {
				quotes.push(quote);
			}
		}
	}

	return quotes;
}
