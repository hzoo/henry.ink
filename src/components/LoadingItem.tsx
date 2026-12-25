export function LoadingItemList({ label }: { label: string }) {
	return <p role="status" aria-label="Loading" class="p-5 text-sm text-[var(--ink-muted)]">{label}</p>;
}
