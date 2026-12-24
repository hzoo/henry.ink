import { useSignal } from "@preact/signals";
import {
	autoFetchEnabled,
	setDomainStatus,
	showQuotePopupOnSelection,
	domainSettings,
} from "@/src/lib/settings";
import { DomainManager } from "./DomainManager";
import { currentDomain, isAllowed, isBlocked } from "@/src/lib/messaging";
import { Icon } from "@/src/components/Icon";

const handleAutoFetchToggle = () => {
	autoFetchEnabled.value = !autoFetchEnabled.value;
};

const handleShowQuotePopupToggle = () => {
	showQuotePopupOnSelection.value = !showQuotePopupOnSelection.value;
};

export function BlueskySettings() {
	const showDomainManager = useSignal(false);

	const handleSetCurrentDomainStatus = (status: "a" | "b" | null) => {
		if (currentDomain.value) {
			setDomainStatus(currentDomain.value, status);
		}
	};

	return (
		<div className="space-y-4">
			{/* Privacy Settings */}
			<div className="p-4 border-b border-[var(--ink-rule)]">
				<div className="flex items-center justify-between mb-2 gap-1">
					<div>
						<label
							htmlFor="auto-fetch"
							className="text-sm font-medium text-[var(--ink-text)]"
						>
							Auto-search posts
						</label>
						<p className="text-xs text-[var(--ink-muted)]">
							{autoFetchEnabled.value
								? "Auto-search enabled for allowed sites"
								: "Manual search only"}
						</p>
					</div>
					<label className="relative inline-flex items-center cursor-pointer">
						<input
							type="checkbox"
							id="auto-fetch"
							role="switch"
							className="peer sr-only"
							checked={autoFetchEnabled.value}
							onChange={handleAutoFetchToggle}
						/>
						<div
							className={`w-9 h-5 rounded-full transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ink-accent)] ${
								autoFetchEnabled.value
									? "bg-[var(--ink-text)]"
									: "bg-[var(--ink-muted)]"
							} after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[var(--ink-paper)] after:rounded-full after:h-4 after:w-4 after:transition-all ${
								autoFetchEnabled.value ? "after:translate-x-4" : ""
							}`}
						/>
					</label>
				</div>

				{/* Domain status management for current site */}
				{autoFetchEnabled.value && currentDomain.value && (
					<div className="mt-4 pt-4 border-t border-[var(--ink-rule)]">
						<div className="flex flex-col gap-2">
							<div className="flex flex-col">
								<div>
									<p className="text-sm font-medium text-[var(--ink-text)]">
										{currentDomain.value}
									</p>
									{(() => {
										const status = domainSettings.value[currentDomain.value];
										if (status === "b") {
											return (
												<p className="text-xs text-[var(--ink-danger)]">
													Site Blocked. Auto-search disabled.
												</p>
											);
										} else if (status === "a") {
											return (
												<p className="text-xs text-[var(--ink-muted)]">
													Site Allowed. Auto-search enabled.
												</p>
											);
										} else {
											return (
												<p className="text-xs text-[var(--ink-text)]">
													Default. Auto-search disabled (site not explicitly
													allowed).
												</p>
											);
										}
									})()}
								</div>
								{/* Action buttons for current domain status */}
								<div className="flex items-center gap-1 -ml-2">
									<button
										title="Allow this site for auto-search"
										aria-label="Allow this site for auto-search"
										onClick={() => handleSetCurrentDomainStatus("a")}
										disabled={isAllowed.value}
										className="min-h-10 rounded px-2 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
									>
										Allow
									</button>
									<button
										title="Block this site"
										aria-label="Block this site"
										onClick={() => handleSetCurrentDomainStatus("b")}
										disabled={isBlocked.value}
										className="min-h-10 rounded px-2 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
									>
										Block
									</button>
									<button
										title="Clear setting for this site"
										aria-label="Clear setting for this site"
										onClick={() => handleSetCurrentDomainStatus(null)}
										disabled={!domainSettings.value[currentDomain.value]}
										className="min-h-10 rounded px-2 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
									>
										Clear
									</button>
								</div>
							</div>
							<button
								onClick={() => (showDomainManager.value = true)}
								className="text-xs text-[var(--ink-muted)] hover:underline hover:text-[var(--ink-text)] text-left flex items-center gap-1"
							>
								<span>Manage all site settings</span>
								<Icon name="chevronRight" className="h-3 w-3" />
							</button>
						</div>
					</div>
				)}

				{/* New toggle for showQuotePopupOnSelection */}
				<div className="flex items-center justify-between mb-2 gap-1 pt-4 border-t border-[var(--ink-rule)] mt-4">
					<div>
						<label
							htmlFor="show-quote-popup"
							className="text-sm font-medium text-[var(--ink-text)]"
						>
							Show quote popup on selection
						</label>
						<p className="text-xs text-[var(--ink-muted)]">
							{showQuotePopupOnSelection.value
								? "Popup will show on text selection"
								: "Popup will not show on text selection"}
						</p>
					</div>
					<label className="relative inline-flex items-center cursor-pointer">
						<input
							type="checkbox"
							id="show-quote-popup"
							role="switch"
							className="peer sr-only"
							checked={showQuotePopupOnSelection.value}
							onChange={handleShowQuotePopupToggle}
						/>
						<div
							className={`w-9 h-5 rounded-full transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ink-accent)] ${
								showQuotePopupOnSelection.value
									? "bg-[var(--ink-text)]"
									: "bg-[var(--ink-muted)]"
							} after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[var(--ink-paper)] after:rounded-full after:h-4 after:w-4 after:transition-all ${
								showQuotePopupOnSelection.value ? "after:translate-x-4" : ""
							}`}
						/>
					</label>
				</div>
			</div>

			{/* Domain Settings Manager Modal */}
			{showDomainManager.value && (
				<DomainManager onClose={() => (showDomainManager.value = false)} />
			)}
		</div>
	);
}
