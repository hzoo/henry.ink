import { useSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { now as generateRkey } from '@atcute/tid';
import { quotedSelection, currentUrl, pageUrl, showCommentDialog } from "@/src/lib/messaging";
import { atCuteState, awaitingStoredLogin } from "@/src/lib/oauth";
import { findDraft, saveDraft, sentDraft } from "@/src/lib/drafts";
import { Avatar } from "@/src/components/Avatar";
import { contentStateSignal } from '@/henry-ink/signals';
import { pageMetadata } from '@/src/lib/page-metadata';
import { discussionShareUrl } from '@/src/lib/reader-url';
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { showOwnPost } from '@/src/lib/postActions';
import type { AppBskyRichtextFacet } from "@atcute/bluesky";

const MAX_CHARS = 300;
const MAX_BYTES = 3000;
const MAX_QUOTE_DISPLAY = 80;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const textEncoder = new TextEncoder();

function handleClose() {
	quotedSelection.value = null;
	showCommentDialog.value = false;
}


const truncateQuote = (quote: string) => {
	let length = 0;
	let end = quote.length;
	for (const { index } of graphemes.segment(quote)) {
		if (length === MAX_QUOTE_DISPLAY) end = index;
		length++;
	}
	if (length <= MAX_QUOTE_DISPLAY) return { text: quote, length };

	// Find the last space within the grapheme-safe prefix to avoid cutting words.
	const truncated = quote.slice(0, end);
	const lastSpace = truncated.lastIndexOf(' ');
	return { text: `${truncated.slice(0, lastSpace > 0 ? lastSpace : undefined)}...`, length };
};

// https://github.com/bluesky-social/social-app/blob/main/src/lib/strings/url-helpers.ts
const shortLink = (url: string) => {
	const { host, pathname, search, hash } = new URL(url);
	const path = (pathname === "/" ? "" : pathname) + search + hash;
	return host + (path.length > 15 ? `${path.slice(0, 13)}...` : path);
};

const webUrl = (url: string) => /^https?:\/\//i.test(url) ? url : "";

// Helper function to create facet for [h↗] with post rkey
const createHenryInkFacet = (text: string, postRkey: string, originalUrl: string): AppBskyRichtextFacet.Main[] => {
	const henryInkText = "[h↗]";
	const henryInkIndex = text.lastIndexOf(henryInkText);
	
	if (henryInkIndex === -1) return [];
	
	const byteStartIndex = textEncoder.encode(text.slice(0, henryInkIndex)).length;
	const byteEndIndex = byteStartIndex + textEncoder.encode(henryInkText).length;
	const henryInkUrl = discussionShareUrl(originalUrl, postRkey);
	
	return [{
		index: { byteStart: byteStartIndex, byteEnd: byteEndIndex },
		features: [{
			$type: "app.bsky.richtext.facet#link",
			uri: henryInkUrl as `${string}:${string}`,
		}],
	}];
};

const fetchPageMetadata = async (originalUrl: string) => {
	const article = contentStateSignal.peek();
	if (article.type === 'success' && article.url === originalUrl) {
		return pageMetadata(originalUrl, article);
	}
	if (typeof browser !== 'undefined' && browser.tabs) {
		try {
			const tabs: { url?: string; title?: string }[] = await browser.tabs.query({ active: true, currentWindow: true });
			const tab = tabs.find(tab => tab.url && pageUrl(tab.url) === originalUrl);
			if (tab?.url) return pageMetadata(originalUrl, { url: tab.url, title: tab.title });
		} catch { /* Metadata must not prevent posting. */ }
	}
	return pageMetadata(originalUrl);
};

// Helper function to create external embed
const createExternalEmbed = async (url: string) => {
	const metadata = await fetchPageMetadata(url);
	
	return {
		$type: "app.bsky.embed.external",
		external: {
			uri: url,
			title: metadata.title,
			description: metadata.description,
			// Note: thumb would require uploading the image as a blob
			// We can add that later if needed
		},
	};
};


export function QuotePopup() {
	// Show popup if either quoted text or comment dialog is active
	if (!quotedSelection.value && !showCommentDialog.value) return null;
	return <QuoteComposer />;
}

const restoreDraft = (url: string, selection: string | null) => {
	const draft = findDraft(url, selection);
	return { initialQuote: selection ?? draft?.quote ?? null, draft: draft?.text };
};

function QuoteComposer() {
	const dialogRef = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		dialog?.showModal();
		const editor = dialog?.querySelector("textarea");
		editor?.setSelectionRange(editor.value.length, editor.value.length);
		return () => dialog?.close();
	}, []);

	// --- State Signals ---
	const { originalUrl, sourceUrl, initialQuote: openedQuote, draft } = useMemo(() => ({
		sourceUrl: currentUrl.peek(),
		originalUrl: webUrl(currentUrl.peek()),
		...restoreDraft(currentUrl.peek(), quotedSelection.peek()),
	}), []);
	const quoteRemoved = useSignal(false);
	const initialQuote = quoteRemoved.value ? null : openedQuote;
	const currentAtCute = atCuteState.value;
	const restoringLogin = !currentAtCute && awaitingStoredLogin.value;
	const signedOut = !currentAtCute && !awaitingStoredLogin.value;
	const quotePreview = useMemo(() => truncateQuote(initialQuote || ''), [initialQuote]);
	const quoted = initialQuote ? `${quotePreview.text.split("\n").map(line => `> ${line}`).join("\n")}` : "";
	const link = signedOut ? originalUrl : originalUrl && "[h↗]";
	const userText = useSignal(draft ?? "");
	const fullText = useMemo(() => [quoted, userText.value.trim(), link].filter(Boolean).join("\n\n"), [quoted, userText.value, link]);
	const isPosting = useSignal(false);
	const postError = useSignal<string | null>(null);
	const previewMetadata = useSignal<{title: string, description: string} | null>(null);
	const userProfile = useSignal<{handle: string, avatar?: string} | null>(null);
	const postRkey = useMemo(generateRkey, []);

	// --- Computed Values ---
	const shortened = signedOut && link ? fullText.slice(0, -link.length) + shortLink(link) : fullText;
	const remainingChars = MAX_CHARS - Array.from(graphemes.segment(shortened)).length;
	const remainingBytes = MAX_BYTES - textEncoder.encode(shortened).length;
	const overLimit = remainingChars < 0 || remainingBytes < 0;
	const isPostDisabled = isPosting.value || restoringLogin || (!initialQuote && !userText.value.trim()) || overLimit;

	// --- Effects ---
	// Effect to fetch metadata for preview
	useEffect(() => {
		let active = true;
		previewMetadata.value = null;
		if (originalUrl) {
			void fetchPageMetadata(originalUrl).then(metadata => {
				if (active) previewMetadata.value = metadata;
			});
		}
		return () => { active = false; };
	}, [originalUrl]);

	// Effect to fetch user profile
	useEffect(() => {
		userProfile.value = null;
		if (!currentAtCute) return;
		const controller = new AbortController();
		const did = currentAtCute.session.info.sub;
		try {
			const handle = localStorage.getItem(`bskyUserHandle_${did}`);
			if (handle) {
				userProfile.value = { handle, avatar: localStorage.getItem(`bskyUserAvatar_${did}`) || undefined };
				return;
			}
		} catch { /* Fetch the profile when its optional cache is unavailable. */ }
		void currentAtCute.rpc.get("app.bsky.actor.getProfile", {
			params: { actor: did }, signal: controller.signal,
		}).then(({ ok, data }) => {
			if (!ok || controller.signal.aborted || atCuteState.peek() !== currentAtCute || !data.handle) return;
			userProfile.value = { handle: data.handle, avatar: data.avatar };
		}).catch(() => { /* Profile details must not prevent composing. */ });
		return () => controller.abort();
	}, [currentAtCute]);

	// --- Event Handlers ---
	const handlePostClick = async () => {
		if (isPostDisabled) return;
		isPosting.value = true;
		postError.value = null;

		const state = atCuteState.peek();
		if (!state?.session || !state?.rpc) {
			postError.value = "You’re signed out. Your comment is still here.";
			isPosting.value = false;
			return;
		}

		const { session, rpc } = state;
		const text = fullText;

		try {
			// Create facets for [h↗] link with rkey
			const facets = originalUrl ? createHenryInkFacet(text, postRkey, originalUrl) : [];

			// Create external embed with metadata
			const embed = originalUrl ? await createExternalEmbed(originalUrl) : undefined;

			// Create post record
			const postRecord: any = {
				$type: "app.bsky.feed.post",
				text,
				createdAt: new Date().toISOString(),
				facets: facets.length > 0 ? facets : undefined,
				embed: embed,
			};

			// Add annotation if there's a quote
			if (initialQuote) {
				postRecord._annotation = {
					quote: initialQuote,
				};
			}

			const { ok, data } = await rpc.post("com.atproto.repo.createRecord", {
				input: {
					repo: session.info.sub,
					collection: "app.bsky.feed.post",
					rkey: postRkey,
					record: postRecord,
				},
			});
			if (!ok) throw new Error(data.message || data.error);
			showOwnPost(state, data, postRecord, { pageUrl: originalUrl });

			sentDraft(sourceUrl, initialQuote, userText.peek());
			if (dialogRef.current?.open) handleClose();
		} catch (err) {
			console.error("Failed to create post:", err);
			postError.value = "Your post couldn’t be sent. Try again.";
		} finally {
			isPosting.value = false;
		}
	};

	return (
		<dialog
			ref={dialogRef}
			aria-label={initialQuote ? 'Quote this page' : 'Comment on this page'}
			className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent open:flex justify-center items-start pt-16 p-4 backdrop:bg-black/30"
			onKeyDown={event => event.stopPropagation()}
			onClose={handleClose}
			onCancel={event => {
				event.preventDefault();
				if (!isPosting.peek()) handleClose();
			}}
			onClick={event => {
				if (event.target === event.currentTarget && !isPosting.peek()) handleClose();
			}}
		>
			<div className="flex max-h-[calc(100dvh-5rem)] w-full max-w-lg flex-col rounded-lg border border-[var(--ink-rule)] bg-[var(--ink-paper)] text-[var(--ink-text)] shadow-xl">
				<div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-[var(--ink-rule)] pl-4 pr-1">
					{currentAtCute ? <>
						<Avatar src={userProfile.value?.avatar} name={userProfile.value?.handle ?? ""} />
						<span className="min-w-0 truncate text-xs text-[var(--ink-muted)]">{userProfile.value?.handle}</span>
					</> : <span className="text-xs text-[var(--ink-muted)]">{initialQuote ? "Quote" : "Comment"}</span>}
					<button type="button" onClick={handleClose} disabled={isPosting.value} aria-label="Close" title="Close"
						className="reader-icon-button ml-auto text-[var(--ink-muted)] hover:text-[var(--ink-text)] disabled:opacity-50">
						<ReaderIcon name="close" />
					</button>
				</div>

				<div className="min-h-0 overflow-y-auto px-4 py-3">
					{initialQuote && (
						<div className="mb-1">
							<blockquote className="ink-passage max-h-40 overflow-y-auto text-sm">{initialQuote}</blockquote>
							<button type="button" className="ink-action" disabled={isPosting.value} onClick={() => {
								saveDraft(sourceUrl, initialQuote, "");
								saveDraft(sourceUrl, null, userText.value);
								quoteRemoved.value = true;
								dialogRef.current?.querySelector("textarea")?.focus();
							}}>Remove quote</button>
						</div>
					)}
					<textarea
						id="quote-reply-textarea"
						aria-label={initialQuote ? "Your comment" : "Your thoughts about this page"}
						autoFocus
						className="block w-full resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-[var(--ink-muted)]"
						rows={4}
						style={{ fieldSizing: "content", minHeight: "96px" }}
						placeholder="Add a comment…"
						value={userText.value}
						onInput={event => {
							userText.value = event.currentTarget.value;
							postError.value = null;
							saveDraft(sourceUrl, initialQuote, userText.value);
						}}
						maxLength={MAX_BYTES}
						disabled={isPosting.value}
					/>
					{previewMetadata.value && originalUrl && (
						<div className="mt-3 rounded-md border border-[var(--ink-rule)] px-3 py-2">
							<p className="line-clamp-2 text-xs font-medium">{previewMetadata.value.title}</p>
							<p className="mt-0.5 line-clamp-2 text-xs text-[var(--ink-muted)]">{previewMetadata.value.description}</p>
							<p className="mt-1 truncate font-mono text-[11px] text-[var(--ink-muted)]">{new URL(originalUrl).hostname}</p>
						</div>
					)}
					<div className="mt-3 space-y-1 text-[11px] text-[var(--ink-muted)]">
						{initialQuote && quotePreview.length > MAX_QUOTE_DISPLAY && <p>The post shows the first {MAX_QUOTE_DISPLAY} characters of the quote.</p>}
						{originalUrl && <p>Posts publicly with a link to <a className="underline underline-offset-4 hover:text-[var(--ink-text)]" href={signedOut ? originalUrl : discussionShareUrl(originalUrl, postRkey)} target="_blank" rel="noopener noreferrer">this page</a>.</p>}
					</div>
				</div>

				<div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--ink-rule)] px-4 py-2">
					{postError.value && <p role="alert" className="min-w-0 text-xs text-[var(--ink-danger)]">{postError.value}</p>}
					<span className={`ml-auto shrink-0 text-xs tabular-nums ${overLimit ? "text-[var(--ink-danger)]" : "text-[var(--ink-muted)]"}`}>
						{remainingBytes < 0 ? `${-remainingBytes} bytes over limit` : remainingChars}
					</span>
					{signedOut && !isPostDisabled ? (
						<a className="ink-button" target="_blank" rel="noopener noreferrer"
							href={`https://bsky.app/intent/compose?text=${encodeURIComponent(fullText)}`}>Post on Bluesky</a>
					) : (
						<button type="button" className="ink-button" onClick={handlePostClick} disabled={isPostDisabled}>
							{isPosting.value ? "Posting…" : signedOut ? "Post on Bluesky" : "Post"}
						</button>
					)}
				</div>
			</div>
		</dialog>
	);
}
