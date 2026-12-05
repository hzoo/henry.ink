import { extractedQuotes, readerAnchors, showReaderAnchor } from "@/src/lib/highlights/signals";
import { Icon } from "@/src/components/Icon";
import { contentStateSignal } from "@/henry-ink/signals";
import { currentUrl } from "@/src/lib/messaging";

interface QuoteIndicatorProps {
	postUri: string;
}

/**
 * Shows a subtle indicator when a post contains quotes that are highlighted in the content
 */
export function QuoteIndicator({ postUri }: QuoteIndicatorProps) {
	const placement = readerAnchors.value;
	if (!placement || placement.article !== contentStateSignal.value || placement.article.url !== currentUrl.value
		|| !placement.root.isConnected || placement.quotes !== extractedQuotes.value) return null;
	const postQuote = placement.quotes?.find(quote => quote.postUri === postUri && placement.anchors.has(quote.id));
	if (!postQuote) return null;

	return (
		<button
			onClick={() => showReaderAnchor(postQuote.id)}
			className="ml-1 flex min-h-10 items-center gap-1 text-[var(--ink-accent)] transition-opacity hover:opacity-80"
			aria-label="Show quote in article"
			title="Show quote in article"
		>
			<Icon name="comment" className="h-3 w-3" />
			<span className="text-[10px] font-medium uppercase tracking-wide">Quote</span>
		</button>
	);
}
