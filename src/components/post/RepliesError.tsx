export function RepliesError({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
	return (
		<div class="flex flex-wrap items-center gap-x-3 text-xs" role="alert">
			<p>Replies could not be loaded.</p>
			<button type="button" class="ink-action" disabled={busy} onClick={onRetry}>Try again</button>
		</div>
	);
}
