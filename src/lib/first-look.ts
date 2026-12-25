import type { ReaderDocumentMode } from './archive-document-mode';

export const FIRST_LOOK_ID = 'first-look';
export const FIRST_LOOK_PATH = '/page';
export const APP_FILES_ID = 'app-files';
export const ARTICLE_META = 'henry-article';
export const FAILURE_META = 'henry-failure';
export const ARTICLE_END = 'henry-article-end';

export interface FirstLookArticle {
  url: string;
  resolvedUrl: string;
  title: string;
  strippedScripts: boolean;
  documentMode: ReaderDocumentMode;
}

export const escapeHtml = (text: string) => text
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const styleText = (css: string) => css.replace(/<\/style/gi, closing => `\\3c ${closing.slice(1)}`);

const SANDBOX = 'allow-same-origin allow-top-navigation-by-user-activation';

/** Headers for source writing served as a page of its own, wherever it is opened. */
export const firstLookHeaders = (policy: string): Record<string, string> => ({
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `${policy}; frame-ancestors 'self'; sandbox ${SANDBOX}`,
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
});

export function failurePage(status: number, source: string, retryAfter?: string | null): string {
  return `<!doctype html><html lang="en"><head><meta name="${FAILURE_META}" content="${status}"${
    retryAfter ? ` data-retry-after="${escapeHtml(retryAfter)}"` : ''}><title>henry.ink</title></head><body><noscript><p>This page couldn’t be loaded.</p><p><a href="${
    escapeHtml(source)}" target="_top" rel="noreferrer">Open original</a></p></noscript></body></html>`;
}

const APP_FILES = /<script type="module"[^>]*><\/script>|<link rel="stylesheet"[^>]*>/g;

/**
 * Puts the article itself in the shell, so it can be read before, or without,
 * the app, and sets the app's files aside until index.html sees the article drawn.
 */
export function withFirstLook(shell: string, source: string): string {
  const frame = `<div id="${FIRST_LOOK_ID}"><noscript><nav><a href="/">henry.ink</a> <a href="${escapeHtml(source)}" rel="noreferrer">Open original</a></nav></noscript>`
    + `<iframe title="Article" sandbox="${SANDBOX}" referrerpolicy="no-referrer" src="${FIRST_LOOK_PATH}?url=${encodeURIComponent(source)}"></iframe></div>`;
  const files = (shell.match(APP_FILES) ?? []).join('');
  return shell.replace(APP_FILES, '')
    .replace('<div id="app">', () => `${frame}<template id="${APP_FILES_ID}">${files}</template><div id="app">`);
}
