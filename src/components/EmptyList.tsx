import { autoFetchEnabled } from "@/src/lib/settings";
import { ManualFetchButton } from "@/src/components/ManualFetchButton";
import {
	isAllowed,
	currentDomain,
	isSearchableUrl,
	isBlocked,
	showCommentDialog,
} from "@/src/lib/messaging";
import { Icon } from "@/src/components/Icon";
import { setDomainStatus } from "@/src/lib/settings";

const handleAllowFromEmptyState = () => {
	if (currentDomain.value) {
		setDomainStatus(currentDomain.value, "a");
	}
};

const handleDenyFromEmptyState = () => {
	if (currentDomain.value) {
		setDomainStatus(currentDomain.value, "b");
	}
};

function AllowButton() {
	return (
		<button
			onClick={handleAllowFromEmptyState}
			className="inline-flex min-h-10 items-center rounded-md bg-[var(--ink-text)] px-4 py-2 text-xs font-medium text-[var(--ink-paper)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
		>
			Allow this site
		</button>
	);
}

function DenyButton() {
	return (
		<button
			onClick={handleDenyFromEmptyState}
			className="inline-flex min-h-10 items-center rounded-md border border-[var(--ink-rule)] px-3 py-1.5 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:text-[var(--ink-text)] disabled:cursor-not-allowed disabled:opacity-50"
		>
			Block this site
		</button>
	);
}

function DomainBadge() {
	return (
		<span className="inline-block rounded bg-[var(--ink-surface)] px-2 py-0.5 font-mono text-xs text-[var(--ink-text)]">
			{currentDomain.value}
		</span>
	);
}

export function EmptyList({ autoAllowDomain, onSearch }: { autoAllowDomain?: string; onSearch: () => void }) {
	const isAutoAllowedHost = Boolean(autoAllowDomain && window.location.hostname === autoAllowDomain);
	const isAllowedWithOverride = isAutoAllowedHost ? true : isAllowed.value;

	return (
		<div className="flex min-h-full flex-col items-center justify-center p-6 text-center">
			{isBlocked.value ? (
				<>
					<h3 className="mb-1 text-sm font-medium text-[var(--ink-text)]">
						Site blocked
					</h3>
					<p className="mb-4 text-xs text-[var(--ink-muted)]">
						<DomainBadge /> is currently blocked. Posts from this site will not be searched.
					</p>
					<AllowButton />
				</>
			) : !isSearchableUrl.value ? (
				<>
					<p className="text-sm text-[var(--ink-muted)]">
						Open a web page to see Bluesky discussions.
					</p>
				</>
			) : autoFetchEnabled.value ? (
				<>
					<h3 className="mb-1 text-sm font-medium text-[var(--ink-text)]">
						{isAllowedWithOverride ? (
							"No Bluesky posts yet"
						) : (
							<>
								<div className="mb-1">Enable auto-search for</div>
								<DomainBadge />
							</>
						)}
					</h3>
					{isAllowedWithOverride ? (
						<p className="mb-4 text-xs text-[var(--ink-muted)]">
							No one has shared this page on Bluesky yet.
						</p>
					) : (
						<>
							<p className="mb-4 text-xs text-[var(--ink-muted)]">
								Domains aren’t searched automatically until you allow them.
							</p>
							<AllowButton />
						</>
					)}
				</>
			) : (
				<>
					<h3 className="mb-1 text-sm font-medium text-[var(--ink-text)]">
						Manual lookup
					</h3>
					<p className="mb-4 text-xs text-[var(--ink-muted)]">
						Search Bluesky for posts about {currentDomain.value}
					</p>
					<ManualFetchButton onSearch={onSearch} disabled={!isSearchableUrl.value || isBlocked.value} />
				</>
			)}

			{isSearchableUrl.value && !isBlocked.value && isAllowedWithOverride && (
				<div className="mt-5">
					<button
						onClick={() => (showCommentDialog.value = true)}
						className="inline-flex min-h-10 items-center rounded-md bg-[var(--ink-text)] px-4 py-2 text-xs font-medium text-[var(--ink-paper)] transition-opacity hover:opacity-90"
					>
						<Icon name="send" className="mr-2 h-3.5 w-3.5" />
						Add a comment
					</button>
				</div>
			)}

			{!autoAllowDomain && isSearchableUrl.value && (
				<div className="mt-6 flex flex-wrap items-center justify-center gap-2">
					{autoFetchEnabled.value && <ManualFetchButton onSearch={onSearch} />}
					<DenyButton />
				</div>
			)}
		</div>
	);
}
