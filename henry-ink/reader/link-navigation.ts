import { sameArticle } from '@/src/lib/annotations/anchors';
import { readerPathForUrl } from '@/src/lib/reader-url';

interface ReaderLinkContext {
  doc: Document;
  url: string;
  resolvedUrl?: string;
  route: (path: string) => void;
}

const OWN_SITE = /(^|\.)(bsky\.app|x\.com|twitter\.com|are\.na)$/;

function opensOnOwnSite({ hostname, pathname }: URL): boolean {
  return OWN_SITE.test(hostname) && !(hostname.endsWith('are.na') && /^\/(editorial|blog)(\/|$)/.test(pathname));
}

export function followReaderLink(event: MouseEvent, { doc, url, resolvedUrl, route }: ReaderLinkContext): void {
  const target = event.target as Element | null;
  const link = target?.closest?.<HTMLAnchorElement | HTMLAreaElement>('a, area');
  if (!link) return;
  event.preventDefault();
  const href = link.getAttribute('href');
  if (!href) return;
  try {
    const destination = new URL(href, resolvedUrl || url);
    if (!['https:', 'http:'].includes(destination.protocol) || destination.username || destination.password) return;
    const destHash = destination.hash;
    destination.hash = '';
    const readerPath = readerPathForUrl(destination.href);
    const ownSite = opensOnOwnSite(destination) && !sameArticle(destination.href, resolvedUrl || url);
    if (ownSite || event.ctrlKey || event.metaKey || link.target === '_blank') {
      const sameSite = !ownSite && destination.origin === new URL(resolvedUrl || url).origin;
      window.open(sameSite ? `${window.location.origin}${readerPath}${destHash}` : destination.href + destHash, '_blank', 'noopener,noreferrer');
    } else if (href.startsWith('#') || (destHash && (sameArticle(destination.href, url) || (!!resolvedUrl && sameArticle(destination.href, resolvedUrl))))) {
      const before = window.location.hash;
      window.location.hash = destHash;
      if (!destHash) doc.defaultView?.scrollTo(0, 0);
      else if (doc !== document) {
        const id = decodeURIComponent(destHash.slice(1));
        (doc.getElementById(id) || doc.getElementsByName(id)[0])?.scrollIntoView();
      } else if (window.location.hash === before) window.dispatchEvent(new Event('hashchange'));
    } else {
      route(destination.origin === window.location.origin ? destination.pathname + destination.search + destHash : `${readerPath}${destHash}`);
    }
  } catch { /* Invalid source links are inert. */ }
}
