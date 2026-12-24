import type { Signal } from "@preact/signals";
import { useSignal } from "@preact/signals";
import { useId } from "preact/hooks";
import { autoFetchEnabled, showQuotePopupOnSelection } from "@/src/lib/settings";
import { DomainManager } from "@/src/components/DomainManager";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { SiteChoice } from "@/src/components/SiteChoice";
import { currentDomain } from "@/src/lib/messaging";

function Setting({ label, value, on, off }: { label: string; value: Signal<boolean>; on: string; off: string }) {
	const id = useId();
	return (
		<div class="flex items-center justify-between gap-4 px-4 py-3">
			<div class="min-w-0">
				<label htmlFor={id} class="text-sm">{label}</label>
				<p id={`${id}-effect`} class="text-xs text-[var(--ink-muted)]">{value.value ? on : off}</p>
			</div>
			<input id={id} type="checkbox" role="switch" class="ink-switch" aria-describedby={`${id}-effect`} checked={value.value}
				onChange={event => { value.value = event.currentTarget.checked; }} />
		</div>
	);
}

export function BlueskySettings() {
	const showSites = useSignal(false);
	return (
		<div class="divide-y divide-[var(--ink-rule)]">
			<Setting label="Automatic search" value={autoFetchEnabled} on="Searches on the sites you allow" off="Searches only when you ask" />
			{autoFetchEnabled.value && (
				<div class="px-4 pt-3 pb-1">
					{currentDomain.value && <>
						<p class="truncate font-mono text-xs">{currentDomain.value}</p>
						<SiteChoice domain={currentDomain.value} />
					</>}
					<button type="button" onClick={() => { showSites.value = true; }} class="flex min-h-10 w-full items-center justify-between text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]">
						All sites
						<ReaderIcon name="chevron" />
					</button>
				</div>
			)}
			<Setting label="Quote button" value={showQuotePopupOnSelection} on="Appears when you select text" off="Quote from the right-click menu" />
			{showSites.value && <DomainManager onClose={() => { showSites.value = false; }} />}
		</div>
	);
}
