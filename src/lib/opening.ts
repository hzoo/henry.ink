const EMPTY_SEGMENT = /^(?:\d+|index|default|amp)?$/i;

/** The address as the reader's bar shows it. */
export function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' && !parsed.search ? '' : `${parsed.pathname}${parsed.search}`;
    return `${parsed.hostname}${path}`;
  } catch {
    return url;
  }
}

export const displaySite = (url: string) => displayUrl(url).split('/')[0].replace(/^www\./, '');

/** What to call a page before it has arrived: the words in its address, or its site. */
export function openingName(url: string): { name: string; site: string } {
  const site = displaySite(url);
  try {
    const segments = new URL(url).pathname.split('/').map(segment => decodeURIComponent(segment).replace(/\.\w{2,5}$/, ''));
    const slug = segments.filter(segment => !EMPTY_SEGMENT.test(segment)).at(-1) ?? '';
    const words = slug.replace(/^(?:\d+[-_])+/, '').split(/[-_\s]+/).filter(Boolean);
    if (words.length > 2 && /^(?=.*\d)[0-9a-f]{8,}$/i.test(words.at(-1)!)) words.pop();
    const mixed = words.filter(word => /\d/.test(word) && /\p{L}/u.test(word));
    if (words.filter(word => /^\p{L}{2,}$/u.test(word)).length < 2 || mixed.length > 1) return { name: site, site: '' };
    const name = words.join(' ');
    return { name: name[0].toUpperCase() + name.slice(1), site };
  } catch {
    return { name: site, site: '' };
  }
}
