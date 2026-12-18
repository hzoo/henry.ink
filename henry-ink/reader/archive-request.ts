import type { ArchiveResponse } from '@/api/archive/routes';

function waitForRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function retryDelay(value: string | null, now = Date.now()): number | null {
  if (!value) return 5000;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  if (!Number.isFinite(delay)) return 5000;
  // Do not retry earlier than a long server cooldown; leave it to the user.
  return delay > 15000 ? null : Math.max(1000, delay);
}

export class ArchiveLoadError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

const FAILURES: Record<number, [message: string, retryable: boolean]> = {
  403: ['This address can’t be opened here.', false],
  404: ['This page no longer exists at its source.', false],
  413: ['This page is too large to show here.', false],
  415: ['This link isn’t a web page.', false],
  504: ['The site took too long to respond.', true],
};

export function archiveFailure(status: number): ArchiveLoadError {
  const [message, retryable] = FAILURES[status] ?? [`The page could not be loaded (${status}).`, true];
  return new ArchiveLoadError(message, retryable);
}

export const archiveRequestDependencies = {
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  wait: waitForRetry,
};

export async function requestArchive(url: string, signal: AbortSignal, onRetry: () => void,
  dependencies: typeof archiveRequestDependencies = archiveRequestDependencies): Promise<ArchiveResponse> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const response = await dependencies.fetch(url, { signal });
    signal.throwIfAborted();
    if (response.ok) return response.json() as Promise<ArchiveResponse>;
    await response.body?.cancel();
    if (response.status === 429) {
      const delay = retryDelay(response.headers.get('Retry-After'));
      if (attempt < 2 && delay !== null) {
        onRetry();
        await dependencies.wait(delay, signal);
        continue;
      }
      throw new ArchiveLoadError('The article service is busy. Try again shortly.', true);
    }
    throw archiveFailure(response.status);
  }
}
