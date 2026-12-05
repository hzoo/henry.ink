import { useId, useRef } from "preact/hooks";
import { Sidebar } from "@/src/components/Sidebar";
import { ArenaSidebar } from "@/src/components/ArenaSidebar";
import { cacheTimeAgo } from "@/src/lib/signals";
import { getTimeAgo } from "@/src/lib/utils/time";
import { queryClient } from "@/src/lib/queryClient";
import { currentUrl, isSearchableUrl } from "@/src/lib/messaging";
import { FirstTimePopup } from "@/src/components/FirstTimePopup";
import { QuotePopup } from "@/src/components/QuotePopup";
import { activeTabSignal, type TabType } from "@/henry-ink/signals";
import { refreshArenaUrl } from "@/src/lib/arena-api";
import { MarginNotes } from "@/henry-ink/components/MarginNotes";
import { notesRevision } from "@/henry-ink/reader/notes";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { targetPostRkey } from "@/src/lib/highlights/signals";
import { atCuteState } from "@/src/lib/oauth";

const sources: { id: TabType; label: string }[] = [
	{ id: "notes", label: "Notes" },
	{ id: "bluesky", label: "Bluesky" },
	{ id: "arena", label: "Are.na" },
];

interface TabbedSidebarProps {
	hidePopup?: boolean;
	autoAllowDomain?: string;
}

export function TabbedSidebar({ hidePopup = false, autoAllowDomain }: TabbedSidebarProps) {
	const id = useId();
	const tabsRef = useRef<HTMLDivElement>(null);
	const activeTab = activeTabSignal.value;
	const selectSource = (source: TabType) => {
		activeTabSignal.value = source;
		if (source !== "bluesky") targetPostRkey.value = null;
	};

	const handleRefresh = () => {
		if (!isSearchableUrl.peek()) return;
		const query = queryClient.getQueryCache().find({
			queryKey: ["posts", currentUrl.peek(), atCuteState.peek()?.session.info.sub ?? null],
			exact: true,
		});
		void query?.fetch().catch(() => {});
	};

	const handleArenaRefresh = () => {
		void refreshArenaUrl(queryClient, currentUrl.peek()).catch(() => {});
	};

	return (
		<div className="relative flex h-full flex-col bg-[var(--ink-paper)] text-[var(--ink-text)]">
			<div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--ink-rule)] px-3">
				<div
					ref={tabsRef}
					role="tablist"
					aria-label="Discussion source"
					className="flex min-w-0 items-center gap-1"
					onKeyDown={event => {
						const index = sources.findIndex(source => source.id === activeTab);
						const next = event.key === "ArrowRight" ? (index + 1) % sources.length
							: event.key === "ArrowLeft" ? (index + sources.length - 1) % sources.length
							: event.key === "Home" ? 0 : event.key === "End" ? sources.length - 1 : null;
						if (next === null) return;
						event.preventDefault();
						selectSource(sources[next].id);
						tabsRef.current?.querySelector<HTMLButtonElement>(`[data-source="${sources[next].id}"]`)?.focus();
					}}
				>
					{sources.map(source => (
						<button
							key={source.id}
							type="button"
							role="tab"
							id={`${id}-${source.id}-tab`}
							data-source={source.id}
							aria-selected={activeTab === source.id}
							aria-controls={`${id}-${source.id}-panel`}
							tabIndex={activeTab === source.id ? 0 : -1}
							onClick={() => selectSource(source.id)}
							className={`relative flex h-11 items-center justify-center px-2.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ink-accent)] ${
								activeTab === source.id
									? "font-medium text-[var(--ink-text)] after:absolute after:inset-x-1.5 after:bottom-0 after:h-[1.5px] after:bg-[var(--ink-accent)]"
									: "text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
							}`}
						>
							{source.label}
						</button>
					))}
				</div>
				<div className="flex h-10 w-10 shrink-0 items-center justify-end">
					{activeTab === "notes" && (
						<button
							type="button"
							onClick={() => { notesRevision.value++; }}
							className="reader-icon-button text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
							aria-label="Refresh notes"
							title="Refresh notes"
						>
							<ReaderIcon name="refresh" />
						</button>
					)}
					{activeTab === "bluesky" && (
						<button
							type="button"
							onClick={handleRefresh}
							className="reader-icon-button text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
							aria-label="Refresh Bluesky discussions"
							title={cacheTimeAgo.value ? `Cached ${getTimeAgo(cacheTimeAgo.value)} — refresh discussions` : "Refresh Bluesky discussions"}
						>
							<ReaderIcon name="refresh" />
						</button>
					)}
					{activeTab === "arena" && (
						<button
							type="button"
							onClick={handleArenaRefresh}
							className="reader-icon-button text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
							aria-label="Refresh Are.na saves"
							title="Refresh Are.na saves"
						>
							<ReaderIcon name="refresh" />
						</button>
					)}
				</div>
			</div>

			<div id={`${id}-bluesky-panel`} role="tabpanel" aria-labelledby={`${id}-bluesky-tab`} className="flex-1 min-h-0 overflow-hidden" hidden={activeTab !== "bluesky"}>
				<Sidebar
					hidePopup={true}
					hideQuotePopup={true}
					autoAllowDomain={autoAllowDomain}
				/>
			</div>
			<div id={`${id}-notes-panel`} role="tabpanel" aria-labelledby={`${id}-notes-tab`} class="flex-1 min-h-0 overflow-hidden" hidden={activeTab !== "notes"}>
				{activeTab === "notes" && <MarginNotes />}
			</div>
			<div id={`${id}-arena-panel`} role="tabpanel" aria-labelledby={`${id}-arena-tab`} class="flex-1 min-h-0 overflow-hidden" hidden={activeTab !== "arena"}>
				{activeTab === "arena" && <ArenaSidebar />}
			</div>

			{!hidePopup && <FirstTimePopup />}
			<QuotePopup />
		</div>
	);
}
