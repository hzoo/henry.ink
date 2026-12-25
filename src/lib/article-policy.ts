import { TRUSTED_CDNS } from '@/api/archive/trusted-cdns';

/** What a cleaned page may load, in the reader's frame and as a page of its own. */
export function articlePolicy(assetOrigin: string): string {
  const assets = `${new URL(assetOrigin).origin}/api/asset-proxy`;
  const fonts = TRUSTED_CDNS.map(host => `https://${host} https://*.${host}`).join(' ');
  return `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src ${assets} data: ${fonts}; font-src ${assets} data: ${fonts}; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'`;
}
