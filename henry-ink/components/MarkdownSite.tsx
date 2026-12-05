import { useLocation } from "preact-iso";
import { useRef } from "preact/hooks";

import { contentStateSignal, contentModeSignal, contentRevision } from "@/henry-ink/signals";
import { useUrlPathSyncer, useContentFetcher } from "@/henry-ink/services";
import { ReadableDocument } from "@/henry-ink/components/ReadableDocument";
import { ArchiveDocument } from "@/henry-ink/components/ArchiveDocument";
import { readerDocumentMode } from "@/henry-ink/reader/document";
import { sanitizeReadableHtml } from "@/henry-ink/reader/readable";
import { useReaderNotes } from "@/henry-ink/reader/notes";
import { isSafeLiveEmbedUrl, parseReaderTarget } from "@/henry-ink/reader/url";
import { currentUrl } from "@/src/lib/messaging";
import { YouTubePlayer } from "@/henry-ink/components/YouTubePlayer";
import { extractYouTubeVideoId } from "@/henry-ink/embed/youtube";
import { ReaderError, ReaderLoading } from "@/henry-ink/components/ReaderStatus";

const examples = [
	{
		title: "Spatial Software",
		domain: "darkblueheaven.com",
		url: "/darkblueheaven.com/spatialsoftware/",
	},
	{
		title: "Reality has a surprising amount of detail",
		domain: "johnsalvatier.org",
		url: "/http://johnsalvatier.org/blog/2017/reality-has-a-surprising-amount-of-detail",
	},
	{
		title: "Mechanical Watch",
		domain: "ciechanow.ski",
		url: "/ciechanow.ski/mechanical-watch/",
	},
	{
		title: "How I cut GTA Online loading times by 70%",
		domain: "nee.lv",
		url: "/nee.lv/2021/02/28/How-I-cut-GTA-Online-loading-times-by-70/",
	},
];

function OpenPageForm() {
	const location = useLocation();
	return (
		<form
			className="mb-10 text-left"
			onSubmit={event => {
				event.preventDefault();
				const input = event.currentTarget.elements.namedItem("url") as HTMLInputElement;
				const parsed = parseReaderTarget(input.value);
				if (!parsed) {
					input.setCustomValidity("Enter a web address, such as example.com/article.");
					input.reportValidity();
					return;
				}
				location.route(`${parsed.canonicalPath}${parsed.hash}`);
			}}
		>
			<label className="sr-only" htmlFor="page-url">Web address</label>
			<div className="flex items-stretch overflow-hidden rounded-md border border-[var(--ink-rule)] bg-[var(--ink-surface)]/50 transition-colors focus-within:border-[var(--ink-accent)]">
				<span
					aria-hidden="true"
					className="hidden select-none items-center pl-3.5 font-mono text-xs text-[var(--ink-muted)] sm:inline-flex"
				>
					henry.ink/
				</span>
				<input
					id="page-url"
					name="url"
					type="text"
					inputMode="url"
					autoComplete="url"
					autoCapitalize="none"
					spellcheck={false}
					required
					placeholder="ciechanow.ski/mechanical-watch/"
					onInput={event => event.currentTarget.setCustomValidity("")}
					className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm text-[var(--ink-text)] placeholder:text-[var(--ink-muted)]/70 focus:outline-none sm:pl-1"
				/>
				<button
					type="submit"
					className="shrink-0 border-l border-[var(--ink-rule)] bg-[var(--ink-text)] px-4 py-3 text-xs font-medium text-[var(--ink-paper)] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ink-accent)]"
				>
					Open page
				</button>
			</div>
		</form>
	);
}

export function MarkdownSite() {
	const contentState = contentStateSignal.value;
	const contentMode = contentModeSignal.value;
	const renderedHtml = useRef<{ source: string; doc: Document; html: string } | null>(null);
	const videoId = contentMode === "embed" ? extractYouTubeVideoId(currentUrl.value) : null;
	const embedContent = contentState.type === "success" && contentState.url === currentUrl.value ? contentState.embed : undefined;
	const prepareReadableHtml = (source: string) => {
		const cached = renderedHtml.current;
		if (cached?.source === source && cached.doc === document) return cached.html;
		const html = sanitizeReadableHtml(source, document);
		renderedHtml.current = { source, doc: document, html };
		return html;
	};

	useUrlPathSyncer();
	useContentFetcher();
	useReaderNotes();

	return (
		<div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
			{!videoId && contentState.type === "loading" && (
				<ReaderLoading key={`${currentUrl.value}:${contentMode}:${contentRevision.value}`} label={contentState.message} />
			)}
			{!videoId && contentState.type === "error" && (
				<ReaderError message={contentState.message} source={currentUrl.value} onRetry={() => contentRevision.value++} />
			)}
			{videoId && <YouTubePlayer key={videoId} videoId={videoId} title={embedContent?.title} />}

			{!videoId && contentState.type === "success" && contentState.url === currentUrl.value && contentState.mode === contentMode && (
				<>
					{contentMode === "archive" && contentState.hasCanvas && contentState.frameable && (
						<div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ink-rule)] bg-[var(--ink-surface)]/70 px-4 py-1.5 text-xs text-[var(--ink-muted)]">
							<span>Interactive graphics are paused in Archive view.</span>
							<button
								type="button"
								onClick={() => { contentModeSignal.value = "live"; }}
								className="shrink-0 font-medium text-[var(--ink-accent)] underline underline-offset-4 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
							>
								Open Live
							</button>
						</div>
					)}
					<div
						className={
							contentMode === "archive" || contentMode === "live"
								? "flex min-h-0 flex-1 flex-col"
								: contentMode === "md"
									? "mx-auto w-full min-w-0 max-w-[62ch] [overflow-wrap:anywhere] [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_pre]:max-w-full [&_pre]:overflow-x-auto"
									: "mx-auto w-full max-w-[62ch]"
						}
					>
						{contentMode === "live" && contentState.frameable && isSafeLiveEmbedUrl(contentState.resolvedUrl || contentState.url) ? (
							<iframe
								key={contentState.resolvedUrl || contentState.url}
								src={contentState.resolvedUrl || contentState.url}
								title={contentState.title || "Live interactive page"}
								sandbox="allow-scripts allow-same-origin"
								referrerPolicy="no-referrer"
								allow=""
								className="min-h-[65vh] w-full flex-1 border-0 bg-white"
							/>
						) : contentMode === "archive" && contentState.html ? (
							<ArchiveDocument
								key={contentState.url}
								html={contentState.html}
								css={contentState.css || ""}
								article={contentState}
								documentMode={readerDocumentMode(contentState.html || "")}
								resolvedUrl={contentState.resolvedUrl}
								url={currentUrl.value}
								title={contentState.title}
								htmlAttrs={contentState.htmlAttrs}
								bodyAttrs={contentState.bodyAttrs}
							/>
						) : (
							<ReadableDocument
								htmlContent={prepareReadableHtml(contentState.html || "")}
							/>
						)}
					</div>
				</>
			)}

			{contentState.type === "idle" && !currentUrl.value && (
				<div className="flex flex-1 items-center justify-center py-8">
					<div className="w-full max-w-[34rem]">
						<h1 className="font-serif text-3xl font-normal tracking-tight text-[var(--ink-text)]">
							henry.ink
						</h1>
						<p className="mt-1.5 mb-8 text-sm text-[var(--ink-muted)]">
							Marginalia for the web — prepend <span className="font-mono text-xs text-[var(--ink-text)]">henry.ink/</span> to any link.
						</p>

						<OpenPageForm />

						<nav aria-label="Example articles" className="text-left">
							<h2 className="mb-1 text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
								Try reading
							</h2>
							<div className="divide-y divide-[var(--ink-rule)] border-t border-[var(--ink-rule)]">
								{examples.map(example => (
									<a
										key={example.url}
										href={example.url}
										className="group flex min-h-11 items-baseline justify-between gap-4 py-2.5 text-sm text-[var(--ink-text)] transition-colors hover:text-[var(--ink-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
									>
										<span className="font-serif text-[15px] group-hover:underline group-hover:underline-offset-4">
											{example.title}
										</span>
										<span className="shrink-0 font-mono text-[11px] text-[var(--ink-muted)] max-sm:hidden">
											{example.domain}
										</span>
									</a>
								))}
							</div>
						</nav>

						<footer className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--ink-rule)] pt-4 text-xs text-[var(--ink-muted)]">
							<a
								href="javascript:location.href='https://henry.ink/'+location.href"
								className="cursor-move font-mono text-[var(--ink-text)] underline decoration-[var(--ink-rule)] underline-offset-4 hover:decoration-[var(--ink-accent)]"
								title="Drag to bookmarks bar"
								onClick={event => {
									event.preventDefault();
									alert("Drag this link to your bookmarks bar to open any page in henry.ink.");
								}}
							>
								→ henry.ink
							</a>
							<span>drag to bookmarks bar</span>
							<span aria-hidden="true" className="text-[var(--ink-rule)]">·</span>
							<a
								href="/tools/bookmarklet"
								className="hover:text-[var(--ink-text)] hover:underline underline-offset-4"
							>
								bookmarklet
							</a>
							<a
								href="https://henryzoo.com"
								target="_blank"
								rel="noopener noreferrer"
								className="ml-auto hover:text-[var(--ink-text)] hover:underline underline-offset-4"
							>
								by henry
							</a>
						</footer>
					</div>
				</div>
			)}
		</div>
	);
}
