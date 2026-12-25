import type { ArchiveResult } from '@/api/archive/processor';
import { ArchiveFetchError } from '@/api/archive/public-fetch';
import { publicApiOrigin } from '@/api/public-origin';
import { readerDocumentMode } from '@/src/lib/archive-document-mode';
import { articlePolicy } from '@/src/lib/article-policy';
import { ARTICLE_END, ARTICLE_META, escapeHtml, firstLookHeaders, styleText, type FirstLookArticle } from '@/src/lib/first-look';

const ATTRIBUTES = String.raw`(?:\s[^\s=">]+="[^"]*")*`;
const OPENING = new RegExp(`^((?:<!doctype[^>]*>)?<html${ATTRIBUTES}>)<head></head>(?=<body${ATTRIBUTES}>)`, 'i');

export const articlePageHeaders = (assetOrigin = publicApiOrigin) => firstLookHeaders(articlePolicy(assetOrigin));

/** The kept copy as one page that a browser can draw while it is still arriving. */
export function articlePage(archive: ArchiveResult): string {
  const opening = OPENING.exec(archive.html);
  if (!opening) throw new ArchiveFetchError('Archive has an unexpected shape', 422);
  const article: FirstLookArticle = {
    url: archive.url,
    resolvedUrl: archive.resolvedUrl,
    title: archive.title,
    strippedScripts: Boolean(archive.strippedScripts),
    documentMode: readerDocumentMode(archive.html),
  };
  return `${opening[1]}<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="${ARTICLE_META}" content="${escapeHtml(JSON.stringify(article))}"><base target="_top">`
    + `<title>${escapeHtml(archive.title)}</title><style>${styleText(archive.css)}</style></head>`
    + `${archive.html.slice(opening[0].length)}<!--${ARTICLE_END}-->`;
}
