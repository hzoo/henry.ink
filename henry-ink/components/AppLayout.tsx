import { useEffect, useId, useLayoutEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { signal, useSignal } from "@preact/signals";
import { LoginButton } from "@/src/components/LoginButton";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { quotedSelection, showCommentDialog, currentUrl } from "@/src/lib/messaging";
import { contentStateSignal, contentModeSignal, videoIdSignal } from "@/henry-ink/signals";
import { parseReaderTarget } from "@/src/lib/reader-url";
import { articleEnd } from "@/src/lib/highlights/signals";

const sidebarWidth = signal(384);
const isResizing = signal(false);
const isMobileSidebarOpen = signal(false);
interface AppLayoutProps {
	children: ComponentChildren;
	sidebar: ComponentChildren;
	hideEmptySidebar?: boolean;
	onNavigate?: (path: string) => void;
}

const clampSidebarWidth = (width: number) =>
	Math.min(600, Math.max(384, width));

const saveSidebarWidth = () => {
	try {
		localStorage.setItem("sidebar-width", sidebarWidth.peek().toString());
	} catch {
		// Resizing still works when browser storage is unavailable.
	}
};

function displayUrl(url: string): string {
	try {
		const parsed = new URL(url);
		const path = parsed.pathname === "/" && !parsed.search ? "" : `${parsed.pathname}${parsed.search}`;
		return `${parsed.hostname}${path}`;
	} catch {
		return url;
	}
}

function InlineAddressBar({ url, onNavigate }: { url: string; onNavigate?: (path: string) => void }) {
	const editing = useSignal(false);
	const draft = useSignal("");
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		editing.value = false;
	}, [url]);

	useEffect(() => {
		if (!editing.value) return;
		const input = inputRef.current;
		if (!input) return;
		input.focus();
		input.select();
	}, [editing.value]);

	return (
		<div class="flex min-w-0 max-w-md flex-1 items-center">
		{!editing.value ? (
			<button
				type="button"
				onClick={() => {
					draft.value = url;
					editing.value = true;
				}}
				title={`Edit URL: ${url}`}
				class="inline-flex min-h-10 min-w-0 flex-1 items-center rounded text-left font-mono text-xs text-[var(--ink-muted)] transition-colors hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] sm:min-h-0 sm:px-2 sm:py-1"
			>
				<span class="truncate sm:hidden">{displayUrl(url).split("/")[0].replace(/^www\./, "")}</span>
				<span class="truncate max-sm:hidden">{displayUrl(url)}</span>
			</button>
		) : (
		<form
			class="flex min-w-0 flex-1 items-center max-sm:absolute max-sm:inset-x-3 max-sm:z-10"
			onSubmit={event => {
				event.preventDefault();
				const parsed = parseReaderTarget(draft.value);
				if (!parsed) {
					inputRef.current?.setCustomValidity("Enter a web address, such as example.com/article.");
					inputRef.current?.reportValidity();
					return;
				}
				editing.value = false;
				const next = `${parsed.canonicalPath}${parsed.hash}`;
				if (onNavigate) onNavigate(next);
				else window.location.assign(next);
			}}
		>
			<input
				ref={inputRef}
				type="text"
				inputMode="url"
				autoCapitalize="none"
				spellcheck={false}
				aria-label="Current page URL"
				value={draft.value}
				onInput={event => {
					event.currentTarget.setCustomValidity("");
					draft.value = event.currentTarget.value;
				}}
				onKeyDown={event => {
					if (event.key === "Escape") {
						event.preventDefault();
						editing.value = false;
					}
				}}
				onBlur={() => {
					editing.value = false;
				}}
				class="h-8 w-full min-w-0 rounded border border-[var(--ink-rule)] bg-[var(--ink-surface)] px-2 font-mono text-xs text-[var(--ink-text)] focus:border-[var(--ink-accent)] focus:outline-none max-sm:h-10"
			/>
		</form>
		)}
		</div>
	);
}

function NoJsCue({ url }: { url: string }) {
	const open = useSignal(false);
	const containerRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		open.value = false;
	}, [url]);

	useEffect(() => {
		if (!open.value) return;
		const controller = new AbortController();
		document.addEventListener("pointerdown", event => {
			if (!containerRef.current?.contains(event.target as Node)) open.value = false;
		}, { signal: controller.signal });
		return () => controller.abort();
	}, [open.value]);

	return (
		<div
			ref={containerRef}
			class="relative shrink-0"
			onFocusOut={event => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) open.value = false;
			}}
			onKeyDown={event => {
				if (event.key !== "Escape" || !open.value) return;
				event.preventDefault();
				event.stopPropagation();
				open.value = false;
				triggerRef.current?.focus();
			}}
		>
			<button
				ref={triggerRef}
				type="button"
				aria-expanded={open.value}
				aria-label="No JS: scripts paused on this page"
				title="Scripts are paused on this page"
				onClick={() => { open.value = !open.value; }}
				class="inline-flex min-h-10 items-center rounded px-1.5 font-mono text-[11px] text-[var(--ink-muted)] transition-colors hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
			>
				No JS
			</button>
			{open.value && (
				<div class="absolute top-full z-50 mt-1 w-64 max-sm:fixed max-sm:inset-x-3 max-sm:top-11 max-sm:w-auto rounded-md border border-[var(--ink-rule)] bg-[var(--ink-paper)] p-3 text-xs shadow-md sm:right-0">
					<p class="font-medium text-[var(--ink-text)]">Scripts are paused</p>
					<p class="mt-1 leading-relaxed text-[var(--ink-muted)]">
						Pages load without JavaScript so highlights stay safe. Interactive parts may appear blank.
					</p>
					<div class="mt-2.5 flex items-center gap-3 border-t border-[var(--ink-rule)] pt-2">
						<a
							href={url}
							target="_blank"
							rel="noopener noreferrer"
							class="text-[var(--ink-text)] underline decoration-[var(--ink-rule)] underline-offset-4 hover:decoration-[var(--ink-accent)]"
						>
							Open original
						</a>
						<a
							href="https://github.com/hzoo/henry.ink/tree/main/extension"
							target="_blank"
							rel="noopener noreferrer"
							class="text-[var(--ink-muted)] hover:text-[var(--ink-text)] hover:underline underline-offset-4"
						>
							Extension
						</a>
					</div>
				</div>
			)}
		</div>
	);
}

export function AppLayout({ children, sidebar, hideEmptySidebar = false, onNavigate }: AppLayoutProps) {
	const scrollContainerRef = useRef<HTMLDivElement>(null);
	const sidebarRef = useRef<HTMLElement>(null);
	const toggleRef = useRef<HTMLButtonElement>(null);
	const mobileSidebarHeaderRef = useRef<HTMLDivElement>(null);
	const resizeHandleRef = useRef<HTMLDivElement>(null);
	const restoreViewportFocusRef = useRef(false);
	const articleJumpRef = useRef(false);
	const resizeControllerRef = useRef<AbortController | null>(null);
	const sidebarId = useId();
	const desktopSidebarOpen = useSignal(false);
	const isDesktop = useSignal(
		typeof window !== "undefined" &&
			window.matchMedia("(min-width: 1024px)").matches,
	);
	const showHeader = Boolean(currentUrl.value?.trim());
	const quote = quotedSelection.value;
	const comment = showCommentDialog.value;
	const hideEmpty = Boolean(hideEmptySidebar && !showHeader && !quote && !comment);
	const mobileOpen = !hideEmpty && !isDesktop.value && isMobileSidebarOpen.value;
	const sidebarClosed = hideEmpty || (isDesktop.value ? !desktopSidebarOpen.value : !mobileOpen);
	const article = contentStateSignal.value;
	const canSwitchMode = article.type === "success" || (article.type === "error" && Boolean(article.held));
	const end = articleEnd.value;
	const showNoJsCue = article.type === "success" && Boolean(article.strippedScripts);

	useEffect(() => {
		try {
			const width = Number(localStorage.getItem("sidebar-width"));
			if (Number.isFinite(width) && width >= 384 && width <= 600) {
				sidebarWidth.value = width;
			}
		} catch {
			// Keep the default width when browser storage is unavailable.
		}

		const controller = new AbortController();
		window.addEventListener("henry:show-notes", () => {
			if (isDesktop.peek()) desktopSidebarOpen.value = true;
			else isMobileSidebarOpen.value = true;
		}, { signal: controller.signal });
		window.addEventListener("henry:show-article", () => {
			if (!isDesktop.peek() && isMobileSidebarOpen.peek()) {
				articleJumpRef.current = true;
				isMobileSidebarOpen.value = false;
			}
		}, { signal: controller.signal });
		const media = window.matchMedia("(min-width: 1024px)");
		const updateViewport = () => {
			if (isDesktop.peek() !== media.matches) {
				const active = document.activeElement;
				if (media.matches && isMobileSidebarOpen.peek()) desktopSidebarOpen.value = true;
				const panelWillClose = !media.matches || !desktopSidebarOpen.peek();
				restoreViewportFocusRef.current = Boolean(
					(panelWillClose && sidebarRef.current?.contains(active)) ||
					(!media.matches && resizeHandleRef.current === active) ||
					(media.matches && mobileSidebarHeaderRef.current?.contains(active)) ||
					(media.matches && !currentUrl.peek()?.trim() && toggleRef.current === active),
				);
			}
			isDesktop.value = media.matches;
			isMobileSidebarOpen.value = !media.matches && desktopSidebarOpen.peek() && Boolean(quotedSelection.peek() || showCommentDialog.peek());
			resizeControllerRef.current?.abort();
			isResizing.value = false;
		};
		updateViewport();
		media.addEventListener("change", updateViewport, {
			signal: controller.signal,
		});

		return () => {
			controller.abort();
			resizeControllerRef.current?.abort();
			isResizing.value = false;
			isMobileSidebarOpen.value = false;
		};
	}, [isDesktop]);

	useEffect(() => {
		if (!window.location.hash && scrollContainerRef.current) {
			scrollContainerRef.current.scrollTop = 0;
		}
	}, [currentUrl.value]);

	useLayoutEffect(() => {
		if (!restoreViewportFocusRef.current) return;
		restoreViewportFocusRef.current = false;
		const target = showHeader || !isDesktop.value ? toggleRef.current : sidebarRef.current;
		target?.focus({ preventScroll: true });
	}, [isDesktop.value, showHeader]);

	useEffect(() => {
		if (!quote && !comment) return;
		if (isDesktop.peek()) desktopSidebarOpen.value = true;
		else isMobileSidebarOpen.value = true;
	}, [quote, comment, isDesktop, desktopSidebarOpen]);

	useLayoutEffect(() => {
		if (!mobileOpen) return;
		const controller = new AbortController();
		const panel = sidebarRef.current;
		panel?.focus();

		document.addEventListener(
			"keydown",
			(event) => {
				if (event.isComposing || event.defaultPrevented || document.querySelector("dialog:modal")) return;
				if (event.key === "Escape") {
					event.preventDefault();
					isMobileSidebarOpen.value = false;
				} else if (event.key === "Tab" && panel) {
					const controls = Array.from(
						panel.querySelectorAll<HTMLElement>(
							"a[href], button, input, select, textarea, summary, [tabindex]",
						),
					).filter(
						(element) =>
							element.tabIndex >= 0 &&
							!element.matches(":disabled") &&
							!element.closest("[inert]") &&
							element.getClientRects().length > 0,
					);
					const first = controls[0];
					const last = controls[controls.length - 1];
					if (!first || !last) {
						event.preventDefault();
						panel.focus();
					} else if (
						event.shiftKey &&
						(document.activeElement === first ||
							document.activeElement === panel)
					) {
						event.preventDefault();
						last.focus();
					} else if (
						!event.shiftKey &&
						(document.activeElement === last ||
							document.activeElement === panel)
					) {
						event.preventDefault();
						first.focus();
					}
				}
			},
			{ signal: controller.signal },
		);

		return () => {
			controller.abort();
			if (!isDesktop.peek() && !articleJumpRef.current) toggleRef.current?.focus({ preventScroll: true });
			articleJumpRef.current = false;
		};
	}, [mobileOpen, isDesktop]);

	const handlePointerDown = (event: PointerEvent) => {
		if (event.button !== 0 || !event.isPrimary) return;
		event.preventDefault();
		resizeControllerRef.current?.abort();
		const controller = new AbortController();
		resizeControllerRef.current = controller;
		const handle = event.currentTarget as HTMLElement;
		const pointerId = event.pointerId;
		const startX = event.clientX;
		const startWidth = sidebarWidth.peek();
		handle.setPointerCapture(pointerId);
		isResizing.value = true;

		const finish = () => {
			controller.abort();
			if (handle.hasPointerCapture(pointerId))
				handle.releasePointerCapture(pointerId);
			isResizing.value = false;
			saveSidebarWidth();
		};
		window.addEventListener(
			"pointermove",
			(move) => {
				if (move.pointerId === pointerId) {
					sidebarWidth.value = clampSidebarWidth(
						startWidth + startX - move.clientX,
					);
				}
			},
			{ signal: controller.signal },
		);
		window.addEventListener(
			"pointerup",
			(up) => {
				if (up.pointerId === pointerId) finish();
			},
			{ signal: controller.signal },
		);
		window.addEventListener(
			"pointercancel",
			(cancel) => {
				if (cancel.pointerId === pointerId) finish();
			},
			{ signal: controller.signal },
		);
		handle.addEventListener("lostpointercapture", finish, {
			signal: controller.signal,
		});
		window.addEventListener("blur", finish, { signal: controller.signal });
	};

	const modeButtonClass = (active: boolean) =>
		`relative inline-flex h-11 items-center justify-center px-1.5 text-xs sm:px-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ink-accent)] disabled:opacity-40 ${
			active
				? "font-medium text-[var(--ink-text)] after:absolute after:inset-x-1.5 after:bottom-0 after:h-[1.5px] after:bg-[var(--ink-accent)]"
				: "text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
		}`;

	const fullBleed = showHeader && !videoIdSignal.value && contentModeSignal.value === "archive";

	return (
		<div class="flex h-dvh flex-col overflow-hidden bg-[var(--ink-paper)] text-[var(--ink-text)] antialiased">
			{!showHeader && !hideEmpty && (
				<button
					ref={toggleRef}
					type="button"
					aria-controls={sidebarId}
					aria-expanded={mobileOpen}
					inert={mobileOpen}
					onClick={() =>
						(isMobileSidebarOpen.value = !isMobileSidebarOpen.value)
					}
					class="fixed right-4 top-4 z-20 inline-flex min-h-10 items-center gap-2 rounded-md border border-[var(--ink-rule)] bg-[var(--ink-paper)] px-3 text-xs font-medium text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] lg:hidden"
				>
					<ReaderIcon name="panel" /> Notes
				</button>
			)}
			{showHeader && (
				<header
					inert={mobileOpen}
					class="relative z-20 shrink-0 border-b border-[var(--ink-rule)] bg-[var(--ink-paper)] px-3 sm:px-4"
				>
					<div class="flex h-11 items-center gap-1 sm:gap-2">
						<a
							href="/"
							class="shrink-0 font-serif text-[15px] font-medium tracking-tight text-[var(--ink-text)] transition-colors hover:text-[var(--ink-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
						>
							henry.ink
						</a>
						<span aria-hidden="true" class="hidden text-xs text-[var(--ink-rule)] sm:inline">/</span>
						<InlineAddressBar url={currentUrl.value} onNavigate={onNavigate} />
						<a
							href={currentUrl.value}
							target="_blank"
							rel="noopener noreferrer"
							aria-label="Open original (new tab)"
							title="Open original"
							class="inline-flex min-h-10 shrink-0 items-center gap-1 rounded px-1.5 text-xs text-[var(--ink-muted)] transition-colors hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
						>
							<span class="hidden md:inline">Original</span>
							<svg
								aria-hidden="true"
								class="h-3 w-3"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
							>
								<path
									strokeWidth={1.75}
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M14 3h7v7m0-7L10 14M10 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-5"
								/>
							</svg>
						</a>
						{showNoJsCue && <NoJsCue url={currentUrl.value} />}
						<nav
							aria-label="Reader view"
							class="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1"
						>
							{!videoIdSignal.value && (
								<div class="flex items-center" role="group" aria-label="Article appearance">
									<button
										type="button"
										aria-pressed={contentModeSignal.value === "archive"}
										disabled={!canSwitchMode}
										onClick={() => (contentModeSignal.value = "archive")}
										class={modeButtonClass(contentModeSignal.value === "archive")}
									>
										Page
									</button>
									<button
										type="button"
										aria-pressed={contentModeSignal.value === "md"}
										disabled={!canSwitchMode}
										onClick={() => (contentModeSignal.value = "md")}
										class={modeButtonClass(contentModeSignal.value === "md")}
									>
										Text
									</button>
								</div>
							)}
							<span aria-hidden="true" class="mx-0.5 hidden h-4 w-px bg-[var(--ink-rule)] sm:inline-block" />
							<LoginButton />
							{end && end.people > 0 && (
								<button
									type="button"
									aria-pressed={end.away}
									aria-label={`${end.people} ${end.people === 1 ? "response" : "responses"} after the article`}
									title={end.away ? "Back to where you were" : "Go to the responses after the article"}
									onClick={() => {
										window.dispatchEvent(new Event("henry:show-article"));
										end.visit();
									}}
									class="relative inline-flex min-h-10 min-w-8 items-center justify-center gap-1 rounded px-1.5 text-xs font-medium tabular-nums text-[var(--ink-accent)] transition-colors hover:bg-[var(--ink-surface)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
								>
									<svg aria-hidden="true" viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" class={end.away ? "rotate-180" : ""}><path d="M6 1v9M2.5 6.5 6 10l3.5-3.5" /></svg>
									{end.people}
								</button>
							)}
							<button
								ref={toggleRef}
								type="button"
								aria-controls={sidebarId}
								aria-expanded={!sidebarClosed}
								aria-label={sidebarClosed ? "Open notes" : "Close notes"}
								title={sidebarClosed ? "Open notes" : "Close notes"}
								onClick={() =>
									isDesktop.value
										? (desktopSidebarOpen.value = !desktopSidebarOpen.value)
										: (isMobileSidebarOpen.value = !isMobileSidebarOpen.value)
								}
								class={`inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] ${
									sidebarClosed
										? "text-[var(--ink-muted)] hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)]"
										: "text-[var(--ink-text)] hover:bg-[var(--ink-surface)]"
								}`}
							>
								<ReaderIcon name="panel" />
								<span class="hidden sm:inline">Notes</span>
							</button>
						</nav>
					</div>
				</header>
			)}
			<div class="flex min-h-0 flex-1 overflow-hidden">
				<main
					inert={mobileOpen}
					class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
				>
					<div
						ref={scrollContainerRef}
						data-reader-scroll
						class="relative flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain"
					>
						<div
							class={
								fullBleed
									? "flex min-h-0 w-full flex-1 flex-col"
									: "flex w-full min-w-0 flex-1 flex-col px-4 py-6 sm:px-8 lg:px-10 lg:py-10"
							}
						>
							{children}
						</div>
					</div>
				</main>
				<div
					ref={resizeHandleRef}
					role="separator"
					tabIndex={0}
					aria-label="Resize notes panel"
					aria-orientation="vertical"
					aria-controls={sidebarId}
					aria-valuemin={384}
					aria-valuemax={600}
					aria-valuenow={sidebarWidth.value}
					class={`reader-resize-handle relative z-50 hidden w-px shrink-0 touch-none cursor-col-resize bg-[var(--ink-rule)] transition-colors hover:bg-[var(--ink-accent)]/60 focus-visible:bg-[var(--ink-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] ${sidebarClosed ? "" : "lg:block"} ${isResizing.value ? "!bg-[var(--ink-accent)]" : ""}`}
					onPointerDown={handlePointerDown}
					onKeyDown={(event) => {
						const offsets: Record<string, number> = {
							ArrowLeft: 16,
							ArrowRight: -16,
						};
						if (
							event.key in offsets ||
							event.key === "Home" ||
							event.key === "End"
						) {
							event.preventDefault();
							sidebarWidth.value =
								event.key === "Home"
									? 384
									: event.key === "End"
										? 600
										: clampSidebarWidth(
												sidebarWidth.peek() + offsets[event.key],
											);
							saveSidebarWidth();
						}
					}}
				/>
				{mobileOpen && (
					<button
						type="button"
						tabIndex={-1}
						aria-label="Close notes"
						class="fixed inset-0 z-30 cursor-default bg-black/30 lg:hidden"
						onClick={() => (isMobileSidebarOpen.value = false)}
					/>
				)}
				<aside
					ref={sidebarRef}
					id={sidebarId}
					tabIndex={-1}
					role={mobileOpen ? "dialog" : undefined}
					aria-modal={mobileOpen ? true : undefined}
					aria-label="Notes and discussions"
					aria-hidden={sidebarClosed ? true : undefined}
					inert={sidebarClosed}
					class={`fixed inset-y-0 right-0 z-40 w-full max-w-[min(28rem,100vw)] flex-col overflow-hidden border-l border-[var(--ink-rule)] bg-[var(--ink-paper)] lg:static lg:z-auto lg:max-w-none lg:shrink-0 lg:border-l-0 ${sidebarClosed ? "hidden" : "flex"}`}
					style={
						isDesktop.value ? { width: `${sidebarWidth.value}px` } : undefined
					}
				>
					<div ref={mobileSidebarHeaderRef} class="absolute right-1 top-0 z-10 flex h-11 items-center lg:hidden">
						<button
							type="button"
							class="inline-flex size-[40px] items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
							aria-label="Close notes"
							title="Close notes"
							onClick={() => (isMobileSidebarOpen.value = false)}
						>
							<ReaderIcon name="close" />
						</button>
					</div>
					{sidebar}
				</aside>
				{isResizing.value && (
					<div
						class="fixed inset-0 z-40 cursor-col-resize select-none"
						aria-hidden="true"
					/>
				)}
			</div>
		</div>
	);
}

export const SidebarContent = ({
	children,
}: {
	children: ComponentChildren;
}) => {
	return <div class="flex-1 min-h-0 overflow-hidden">{children}</div>;
};
