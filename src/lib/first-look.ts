import type { ReaderDocumentMode } from './archive-document-mode';
import { displaySite, displayUrl, openingName } from './opening';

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

const ORIGINAL_ICON = '<svg aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" d="M14 3h7v7m0-7L10 14M10 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-5"/></svg>';
const APP_FILES = /<script type="module"[^>]*><\/script>|<link rel="stylesheet"[^>]*>/g;

/**
 * Puts the article itself in the shell, so it can be read before, or without,
 * the app, and sets the app's files aside until index.html sees the article drawn.
 */
export function withFirstLook(shell: string, source: string): string {
  const { name, site } = openingName(source);
  const bar = `<div id="first-bar"><a class="home" href="/">henry.ink</a><span class="slash" aria-hidden="true">/</span>`
    + `<span class="address"><span>${escapeHtml(displayUrl(source))}</span><span>${escapeHtml(displaySite(source))}</span></span>`
    + `<a class="original" href="${escapeHtml(source)}" target="_blank" rel="noopener noreferrer" aria-label="Open original (new tab)"><span>Original</span>${ORIGINAL_ICON}</a></div>`;
  const frame = `<div id="${FIRST_LOOK_ID}"><noscript><style>#first-look .opening { display: none; } #first-bar .original { display: inline-flex !important; }</style></noscript>`
    + `<div class="opening" role="status"><p class="opening-name">${escapeHtml(name)}</p><p class="opening-site">${escapeHtml(site)}</p></div>`
    + `<iframe title="Article" sandbox="${SANDBOX}" referrerpolicy="no-referrer" src="${FIRST_LOOK_PATH}?url=${encodeURIComponent(source)}"></iframe></div>`;
  const files = (shell.match(APP_FILES) ?? []).join('');
  return shell.replace(APP_FILES, '')
    .replace('<div id="app"></div>', () => `${frame}<template id="${APP_FILES_ID}">${files}</template><div id="app"></div>${bar}`);
}
