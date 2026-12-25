export function ReaderError({ message, source, onRetry }: { message: string; source: string; onRetry?: () => void }) {
  return <div class="px-4 py-4 text-sm text-[var(--ink-muted)]">
    <p role="alert" class="text-[var(--ink-text)] [overflow-wrap:anywhere]">{message}</p>
    <div class="mt-1 flex flex-wrap items-center gap-4 text-xs">
      {onRetry && <button class="min-h-10 underline underline-offset-4 hover:text-[var(--ink-text)]" onClick={onRetry}>Try again</button>}
      <a class="inline-flex min-h-10 items-center underline underline-offset-4 hover:text-[var(--ink-text)]" href={source} target="_blank" rel="noopener noreferrer">Open original</a>
    </div>
  </div>;
}
