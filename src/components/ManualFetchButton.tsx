export function ManualFetchButton({ onSearch, disabled }: { onSearch: () => void; disabled?: boolean }) {
	return (
		<button
			className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-[var(--ink-rule)] bg-[var(--ink-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--ink-text)] transition-colors hover:border-[var(--ink-accent)] disabled:cursor-not-allowed disabled:opacity-50"
			onClick={onSearch}
			disabled={disabled}
			aria-label="Search for Bluesky posts"
		>
			Search Bluesky
		</button>
	);
}
