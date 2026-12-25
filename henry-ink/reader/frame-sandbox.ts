const LOCKED = 'allow-same-origin';

function readerHearsLockedFrame(): boolean {
  const probe = document.createElement('iframe');
  probe.setAttribute('sandbox', LOCKED);
  probe.hidden = true;
  document.body.append(probe);
  let heard = false;
  const doc = probe.contentDocument;
  doc?.addEventListener('henry-probe', () => { heard = true; });
  doc?.dispatchEvent(new Event('henry-probe'));
  probe.remove();
  return heard;
}

let sandbox: string | undefined;

/**
 * WebKit drops the reader's own listeners in a frame without allow-scripts (https://bugs.webkit.org/show_bug.cgi?id=218086).
 * There the article's script-src 'none' policy is what keeps its scripts from running.
 */
export function articleSandbox(): string {
  sandbox ??= readerHearsLockedFrame() ? LOCKED : `${LOCKED} allow-scripts`;
  return sandbox;
}
