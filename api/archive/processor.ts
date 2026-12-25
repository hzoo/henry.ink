import { failureForLog } from "@/api/log";
import type { Url } from "lightningcss";
import { transform, transformStyleAttribute } from "@/api/archive/css-parser";
import { readerHtmlPolicy, READER_ROOT_ATTRIBUTES } from "@/src/lib/reader-html-policy";
import { readerDocumentMode, READER_DOCTYPES } from "@/src/lib/archive-document-mode";
import { assetProxyUrl } from "@/api/archive/asset-signature";
import { validatedEmbeddedFont } from "@/api/archive/asset-validation";
import { capturePage } from "@/api/archive/browser-capture";
import { rewriteCssImageUrls, type FlattenCssOptions } from "@/api/archive/captured-css";
import { validatedEmbeddedSvg } from "@/api/archive/embedded-svg";
import {
  documentDoctypeText,
  parseHtmlDocument,
  purifier,
  type ParsedHtmlDocument,
} from "@/api/archive/html-dom";
import { archiveCacheKey, SnapshotCache, type Admit, type CacheOptions } from "@/api/archive/snapshot-cache";
import { ArchiveFetchError } from "@/api/archive/public-fetch";
import { rewriteSrcset } from "@/api/archive/srcset";
import { usedCss } from "@/api/archive/used-css";
import { isTrustedCDN } from "@/api/archive/trusted-cdns";
import { publicApiOrigin } from "@/api/public-origin";

const INLINE_NON_RASTER = /^\s*data\s*:(?!image\/(?:png|jpeg|gif|webp|avif)[;,])/i;
const MAX_CSS_BYTES = 2 * 1024 * 1024;
const KEEP_STYLED_MS = 60 * 60 * 1000;
export const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
const PLACEHOLDER_FILE = /(?:^|[/_-])(?:blank|spacer|placeholder|transparent|lazy(?:load)?|loading|pixel|1x1)[^/?]*\.(?:gif|png|jpe?g|svg|webp)(?:[?#]|$)/i;
const isPlaceholderImage = (address: string) =>
  /^data:/i.test(address) || (address.length <= 2048 && PLACEHOLDER_FILE.test(address));
const LAZY_IMAGE_ATTRIBUTES = { src: ["data-src", "data-lazy-src"], srcset: ["data-srcset", "data-lazy-srcset"] };

function ensureBodyElement(document: Document): HTMLElement {
  if (document.body && document.body.localName === "body") return document.body;
  const body = document.createElement("body");
  if (document.body) document.body.replaceWith(body);
  else document.documentElement?.appendChild(body);
  return body;
}

/**
 * The one cleaning pass: the reader's allowlist, applied in place to the parsed
 * page. Everything written into the document afterwards (proxied asset
 * addresses, resolved links, rewritten inline styles) is generated here.
 */
function cleanDocument(document: Document): void {
  // Legacy pages sometimes wrap article text in forms. Remove submission
  // controls before the allowlist unwraps the form around the readable content.
  document.querySelectorAll("form").forEach(form => {
    form.querySelectorAll("input, select, textarea, button").forEach(control => control.remove());
  });
  const head = document.head && document.head.localName === "head" ? document.head : document.createElement("head");
  head.replaceChildren();
  const body = ensureBodyElement(document);
  document.documentElement.replaceChildren(head, body);
  // The reader copies a fixed list of root attributes by name, as text. Keep
  // exactly those on <html> and <body>, including legacy ones the allowlist drops.
  const kept = [document.documentElement, body].map(root => {
    const attributes = READER_ROOT_ATTRIBUTES.flatMap(name => {
      const value = root.getAttribute(name);
      return value === null ? [] : [[name, value] as const];
    });
    for (const name of root.getAttributeNames()) root.removeAttribute(name);
    return { root, attributes };
  });
  // SANITIZE_DOM would also drop ordinary anchors named like DOM properties
  // (id="title", id="links", id="attributes"). Shadowing names were already
  // stripped when parsing; the browser applies the full policy before rendering.
  try {
    purifier.sanitize(body, { ...readerHtmlPolicy, IN_PLACE: true, SANITIZE_DOM: false });
  } finally {
    purifier.removed.length = 0;
  }
  for (const element of body.querySelectorAll("[src], [href]")) {
    for (const attribute of ["src", "href"]) {
      if (INLINE_NON_RASTER.test(element.getAttribute(attribute) || "")) element.removeAttribute(attribute);
    }
  }
  for (const { root, attributes } of kept) for (const [name, value] of attributes) root.setAttribute(name, value);
}

function rewriteArchiveCssUrl(rawUrl: string, baseUrl: string, assetProxyBaseUrl: string): string {
  if (rawUrl.startsWith("#") || /^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(rawUrl)) return rawUrl;
  if (/^data:/i.test(rawUrl)) return validatedEmbeddedSvg(rawUrl) || validatedEmbeddedFont(rawUrl) || "about:blank";
  try {
    const absolute = new URL(rawUrl, baseUrl);
    if (absolute.protocol !== "https:" && absolute.protocol !== "http:") return "about:blank";
    if (isTrustedCDN(absolute.href)) return absolute.href;
    return assetProxyUrl(assetProxyBaseUrl, absolute.href);
  } catch {}
  return "about:blank";
}

function createCssUrlVisitor(baseUrl: string, assetProxyBaseUrl: string) {
  const visitUrl = (value: Url): Url => ({
    ...value,
    url: rewriteArchiveCssUrl(value.url, baseUrl, assetProxyBaseUrl),
  });
  return {
    Url: visitUrl,
    ImageExit(image: Parameters<typeof rewriteCssImageUrls>[0]) {
      if (image.type === "image-set") return rewriteCssImageUrls(image, visitUrl);
    },
  };
}

/** Rewrites CSS asset URLs to signed asset-proxy addresses. */
export function rewriteAssetUrlsInCSS(css: string, baseUrl: string, assetProxyBaseUrl: string): string {
  if (!css.trim()) return "";
  if (Buffer.byteLength(css) > MAX_CSS_BYTES) return "";
  const visitor = createCssUrlVisitor(baseUrl, assetProxyBaseUrl);
  try {
    return transform({
      filename: "assets.css",
      code: Buffer.from(css),
      errorRecovery: true,
      visitor: {
        ...visitor,
        Rule: { import() { return []; } },
      },
    }).code.toString();
  } catch { return ""; }
}

function rewriteInlineStyleAttribute(style: string, baseUrl: string, assetProxyBaseUrl: string): string | null {
  if (Buffer.byteLength(style) > MAX_CSS_BYTES) return null;
  if (!style.trim()) return "";
  try {
    return transformStyleAttribute({
      code: Buffer.from(style),
      errorRecovery: true,
      visitor: createCssUrlVisitor(baseUrl, assetProxyBaseUrl),
    }).code.toString().trim();
  } catch { return null; }
}

function extractRootAttributes(element: Element): Record<string, string> {
  const attributes: Record<string, string> = { class: "", style: "" };
  for (const name of READER_ROOT_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value !== null) attributes[name] = value;
  }
  return attributes;
}

export interface ArchiveResponse {
  url?: string;
  resolvedUrl?: string;
  html: string;
  css?: string;
  textContent: string;
  title?: string;
  strippedScripts?: boolean;
  htmlAttrs?: Record<string, string>;
  bodyAttrs?: Record<string, string>;
}

export interface ArchiveResult {
  url: string;
  resolvedUrl: string;
  html: string;
  css: string;
  textContent: string;
  title: string;
  strippedScripts?: boolean;
  /** A stylesheet failed in a way that may pass, so a complete copy is worth keeping over this one. */
  stylesMissing?: boolean;
  htmlAttrs: Record<string, string>;
  bodyAttrs: Record<string, string>;
}

export function isArchiveResult(value: unknown): value is ArchiveResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return ["html", "css", "textContent", "title", "url", "resolvedUrl"]
    .every(key => typeof result[key] === "string")
    && ["strippedScripts", "stylesMissing"].every(key => result[key] === undefined || typeof result[key] === "boolean")
    && ["htmlAttrs", "bodyAttrs"].every(key => {
      const attrs = result[key];
      return attrs !== null && typeof attrs === "object" && !Array.isArray(attrs)
        && Object.values(attrs).every(value => typeof value === "string");
    });
}

type CapturedPage = Awaited<ReturnType<typeof capturePage>>;
type ArchiveCapture = (url: string, options?: FlattenCssOptions) => Promise<
  Omit<CapturedPage, "pageData" | "parsed"> & {
    parsed?: ParsedHtmlDocument;
    pageData: Omit<CapturedPage["pageData"], "strippedScripts"> & {
      strippedScripts?: boolean;
    };
  }
>;

function consumeParsedDocument(captured: { parsed?: ParsedHtmlDocument }): ParsedHtmlDocument | undefined {
  const parsed = captured.parsed;
  if (!parsed) return undefined;
  captured.parsed = undefined;
  return typeof parsed.document?.querySelectorAll === "function" ? parsed : undefined;
}

/** One cleaned copy per page: nothing in it depends on who asked. */
export function cacheArchives(render: (url: string) => Promise<ArchiveResult>, options: Partial<CacheOptions<ArchiveResult>> = {}) {
  const cache = new SnapshotCache<ArchiveResult>({
    maxEntries: 50, maxBytes: 32 * 1024 * 1024, ttlMs: 15 * 60 * 1000,
    concurrency: 2, maxPending: 8,
    shouldCache: (value, held) => !value.stylesMissing || !held || !!held.value.stylesMissing || held.heldMs >= KEEP_STYLED_MS,
    ...options,
  });
  return async (url: string, admitCapture?: Admit, signal?: AbortSignal): Promise<ArchiveResult> => {
    const result = await cache.getOrCreate(archiveCacheKey(url), () => render(url), admitCapture, signal);
    return result.url === url ? result : { ...result, url };
  };
}

export function createArchiveService(
  capture?: ArchiveCapture,
  { assetOrigin = publicApiOrigin, ...options }: Partial<CacheOptions<ArchiveResult>> & { assetOrigin?: string } = {},
) {
  return cacheArchives(url => renderArchive(url, assetOrigin, capture), options);
}

export async function renderArchive(
  url: string,
  assetProxyBaseUrl = publicApiOrigin,
  capture: ArchiveCapture = (url, options) => capturePage(url, undefined, options),
): Promise<ArchiveResult> {
  const startTime = Date.now();
  const captured = await capture(url, {
    rewriteUrl: (rawUrl, baseUrl) => rewriteArchiveCssUrl(rawUrl, baseUrl, assetProxyBaseUrl),
  });
  const { fullHTMLContent, pageData, cssSources } = captured;
  const baseUrl = pageData.baseUrl;
  const pageMetadata = pageData.metadata;
  const allCSS = cssSources.map(source => {
    if (source.rewritten && !source.media) return source.content;
    const css = source.media ? `@media ${source.media} {\n${source.content}\n}` : source.content;
    return rewriteAssetUrlsInCSS(css, source.baseUrl, assetProxyBaseUrl);
  }).join("\n");
  const processedCSS = Buffer.byteLength(allCSS) <= MAX_CSS_BYTES ? allCSS : "";

  try {
    const { document, isXml } = consumeParsedDocument(captured) ?? parseHtmlDocument(fullHTMLContent);
    const doctype = documentDoctypeText(document, isXml);

    cleanDocument(document);

    // Recover declarative lazy images without executing the site's loader.
    document.querySelectorAll("img, picture source").forEach(element => {
      for (const name of element.localName === "img" ? ["src", "srcset"] as const : ["srcset"] as const) {
        const current = element.getAttribute(name);
        if (current && !isPlaceholderImage(current.trim())) continue;
        const lazy = LAZY_IMAGE_ATTRIBUTES[name].map(attribute => element.getAttribute(attribute)).find(Boolean);
        if (lazy) element.setAttribute(name, lazy);
      }
    });

    const processImageUrl = (rawUrl: string) => {
      if (/^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(rawUrl)) return rawUrl;
      try {
        const absolute = new URL(rawUrl, baseUrl);
        if (absolute.protocol !== "http:" && absolute.protocol !== "https:") return "";
        return assetProxyUrl(assetProxyBaseUrl, absolute.href);
      } catch { return ""; }
    };

    document.querySelectorAll("img[src]").forEach((img: Element) => {
      const src = img.getAttribute("src");
      if (src) img.setAttribute("src", processImageUrl(src));
    });

    document.querySelectorAll("source[srcset], img[srcset]").forEach((source: Element) => {
      const srcset = source.getAttribute("srcset");
      if (srcset) {
        const processedSrcset = rewriteSrcset(srcset, processImageUrl);
        if (processedSrcset) source.setAttribute("srcset", processedSrcset);
        else source.removeAttribute("srcset");
      }
    });

    for (const root of [document.documentElement, document.body]) {
      if (!root.hasAttribute("style")) continue;
      const rewritten = rewriteInlineStyleAttribute(root.getAttribute("style") || "", baseUrl, assetProxyBaseUrl);
      if (rewritten === null) root.removeAttribute("style");
      else root.setAttribute("style", rewritten);
    }

    document.body.querySelectorAll("[style]").forEach((element: Element) => {
      const style = element.getAttribute("style") || "";
      if (Buffer.byteLength(style) > MAX_CSS_BYTES) {
        element.removeAttribute("style");
        return;
      }
      if (!/url\s*\(|image-set\s*\(|\\/i.test(style)) return;
      const rewritten = rewriteInlineStyleAttribute(style, baseUrl, assetProxyBaseUrl);
      if (rewritten === null) element.removeAttribute("style");
      else element.setAttribute("style", rewritten);
    });

    // Resolve against the captured document base, which can differ from the
    // requested URL after redirects or a source <base> element. Links keep
    // their source destination; the reader decides where a click goes.
    document.querySelectorAll("a[href], area[href]").forEach((link: Element) => {
      const href = (link.getAttribute("href") || "").trim();
      if (!href) return;
      if (href.startsWith("#")) {
        link.setAttribute("href", href);
        link.setAttribute("target", "_self");
        return;
      }
      try {
        const destination = new URL(href, baseUrl);
        if (destination.protocol !== "http:" && destination.protocol !== "https:") return;
        link.setAttribute("href", destination.href);
      } catch { link.removeAttribute("href"); }
    });

    const textContent = document.body?.textContent || "";
    const cleanHTML = READER_DOCTYPES[readerDocumentMode(doctype)] + document.documentElement.outerHTML;
    if (Buffer.byteLength(cleanHTML) + Buffer.byteLength(textContent) > MAX_ARCHIVE_BYTES) {
      throw new ArchiveFetchError("Page is too large", 413);
    }
    const extractionTime = Date.now() - startTime;
    console.log(`Archive: ${new URL(url).hostname} ${extractionTime}ms`);

    return {
      url,
      resolvedUrl: pageMetadata.url,
      html: cleanHTML,
      css: usedCss(processedCSS, document),
      textContent,
      title: pageMetadata.title,
      strippedScripts: Boolean(pageData.strippedScripts),
      ...(pageData.stylesMissing && { stylesMissing: true }),
      htmlAttrs: extractRootAttributes(document.documentElement),
      bodyAttrs: extractRootAttributes(document.body),
    };
  } catch (error) {
    console.error("Archive failed:", failureForLog(error));
    throw error;
  }
}
