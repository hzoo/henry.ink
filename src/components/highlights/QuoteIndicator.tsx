import { extractedQuotes, readerAnchors, showReaderAnchor } from "@/src/lib/highlights/signals";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { contentStateSignal } from "@/henry-ink/signals";
import { currentUrl } from "@/src/lib/messaging";

export function QuoteIndicator({ postUri }: { postUri: string }) {
	const placement = readerAnchors.value;
	if (!placement || placement.article !== contentStateSignal.value || placement.article.url !== currentUrl.value
		|| !placement.root.isConnected || placement.quotes !== extractedQuotes.value) return null;
	const postQuote = placement.quotes?.find(quote => quote.postUri === postUri && placement.anchors.has(quote.id));
	if (!postQuote) return null;

	return (
		<button
			type="button"
			onClick={() => showReaderAnchor(postQuote.id)}
			class="reader-icon-button shrink-0 text-[var(--ink-accent)]"
			aria-label="Show quote in article"
			title="Show quote in article"
		>
			<ReaderIcon name="arrow" />
		</button>
	);
}
