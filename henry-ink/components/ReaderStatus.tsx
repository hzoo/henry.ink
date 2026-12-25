import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

export function ReaderLoading({ label = 'Opening page' }: { label?: string }) {
  const visible = useSignal(false);
  useEffect(() => {
    const timer = setTimeout(() => { visible.value = true; }, 650);
    return () => clearTimeout(timer);
  }, []);
  if (!visible.value) return null;
  return <div role="status" class="flex items-center gap-2 px-4 py-3 text-xs text-[var(--ink-muted)]">
    <svg aria-hidden="true" class="h-3.5 w-3.5 motion-safe:animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <circle cx="12" cy="12" r="9" opacity=".2" />
      <path d="M12 3a9 9 0 0 1 9 9" stroke-linecap="round" />
    </svg>
    {label}
  </div>;
}

export function ReaderError({ message, source, onRetry }: { message: string; source: string; onRetry?: () => void }) {
  return <div class="px-4 py-4 text-sm text-[var(--ink-muted)]">
    <p role="alert" class="text-[var(--ink-text)] [overflow-wrap:anywhere]">{message}</p>
    <div class="mt-1 flex flex-wrap items-center gap-4 text-xs">
      {onRetry && <button class="min-h-10 underline underline-offset-4 hover:text-[var(--ink-text)]" onClick={onRetry}>Try again</button>}
      <a class="inline-flex min-h-10 items-center underline underline-offset-4 hover:text-[var(--ink-text)]" href={source} target="_blank" rel="noopener noreferrer">Open original</a>
    </div>
  </div>;
}
