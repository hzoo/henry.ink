// Font hosts the reader loads directly instead of through the asset proxy.
// Only hosts whose operator alone decides what is served belong here.

export const TRUSTED_CDNS = [
  'fonts.gstatic.com',
  'use.typekit.net',
  'fonts.bunny.net',
] as const;

/**
 * Check if a URL/hostname is from a trusted CDN
 * Uses secure domain matching to prevent subdomain spoofing
 */
export function isTrustedCDN(urlOrHostname: string): boolean {
  try {
    const url = new URL(urlOrHostname);
    return isTrustedCDNDomain(url.hostname);
  } catch {
    // If not a valid URL, treat as hostname
    return isTrustedCDNDomain(urlOrHostname);
  }
}

/**
 * Check if a hostname is from a trusted CDN domain
 * Prevents spoofing like "evil-cdnjs.cloudflare.com" or "cloudflare.com.malicious.com"
 */
function isTrustedCDNDomain(hostname: string): boolean {
  const normalizedHostname = hostname.replace(/^www\./, '').toLowerCase();
  
  return TRUSTED_CDNS.some(trustedDomain => {
    const normalizedTrusted = trustedDomain.toLowerCase();
    
    // Must be exact match OR a proper subdomain (preceded by a dot)
    return normalizedHostname === normalizedTrusted || 
           normalizedHostname.endsWith('.' + normalizedTrusted);
  });
}
