import { transform, transformStyleAttribute, type Url } from "lightningcss";
import { readerHtmlPolicy, READER_ROOT_ATTRIBUTES } from "@/src/lib/reader-html-policy";
import { readerDocumentMode, READER_DOCTYPES } from "@/src/lib/archive-document-mode";
import { assetProxyUrl } from "@/api/archive/asset-signature";
import { validatedEmbeddedFont } from "@/api/archive/asset-validation";
import { capturePage } from "@/api/archive/browser-capture";
import { rewriteCssImageUrls } from "@/api/archive/captured-css";
import { validatedEmbeddedSvg } from "@/api/archive/embedded-svg";
import {
  documentDoctypeText,
  parseHtmlDocument,
  purifier,
  takeParsedDocument,
} from "@/api/archive/html-dom";
import { archiveCacheKey, SnapshotCache, type CacheOptions } from "@/api/archive/snapshot-cache";
import { rewriteSrcset } from "@/api/archive/srcset";
import { isTrustedCDN } from "@/api/archive/trusted-cdns";
import { publicApiOrigin } from "@/api/public-origin";

const INLINE_NON_RASTER = /^\s*data\s*:(?!image\/(?:png|jpeg|gif|webp|avif)[;,])/i;
const MAX_CSS_BYTES = 2 * 1024 * 1024;
const FONT_REGEX = /\.(woff2?|ttf|otf|eot)(\?.*)?$/i;
const IMAGE_REGEX = /\.(jpe?g|png|gif|webp|svg|avif|bmp)(\?.*)?$/i;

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

function createCssUrlVisitor(baseUrl: string, assetProxyBaseUrl: string) {
  const visitUrl = (value: Url): Url => {
    if (value.url.startsWith("#") || /^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(value.url)) return value;
    if (/^data:/i.test(value.url)) return { ...value, url: validatedEmbeddedSvg(value.url) || validatedEmbeddedFont(value.url) || "about:blank" };
    try {
      const absolute = new URL(value.url, baseUrl);
      if (absolute.protocol !== "https:" && absolute.protocol !== "http:") return { ...value, url: "about:blank" };
      if (isTrustedCDN(absolute.href)) return { ...value, url: absolute.href };
      if (FONT_REGEX.test(absolute.href) || IMAGE_REGEX.test(absolute.href)) {
        return { ...value, url: assetProxyUrl(assetProxyBaseUrl, absolute.href) };
      }
    } catch {}
    return { ...value, url: "about:blank" };
  };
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

interface ArchiveResult {
  html: string;
  css: string;
  textContent: string;
  title: string;
  author: string;
  publishedTime: string;
  domain: string;
  url: string;
  resolvedUrl: string;
  frameable?: boolean;
  hasCanvas?: boolean;
  extractionTime: number;
  contentSize: number;
  htmlAttrs: Record<string, string>;
  bodyAttrs: Record<string, string>;
}

function isArchiveResult(value: unknown): value is ArchiveResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return ["html", "css", "textContent", "title", "author", "publishedTime", "domain", "url", "resolvedUrl"]
    .every(key => typeof result[key] === "string")
    && ["extractionTime", "contentSize"].every(key => typeof result[key] === "number" && Number.isFinite(result[key]))
    && (result.frameable === undefined || typeof result.frameable === "boolean")
    && (result.hasCanvas === undefined || typeof result.hasCanvas === "boolean")
    && ["htmlAttrs", "bodyAttrs"].every(key => {
      const attrs = result[key];
      return attrs !== null && typeof attrs === "object" && !Array.isArray(attrs)
        && Object.values(attrs).every(value => typeof value === "string");
    });
}

type CapturedPage = Awaited<ReturnType<typeof capturePage>>;
type ArchiveCapture = (url: string) => Promise<
  Omit<CapturedPage, "pageData"> & {
    pageData: Omit<CapturedPage["pageData"], "frameable" | "hasCanvas"> & {
      frameable?: boolean;
      hasCanvas?: boolean;
    };
  }
>;

/** One cleaned copy per page: nothing in it depends on who asked. */
export function createArchiveService(capture: ArchiveCapture = capturePage, { assetOrigin = publicApiOrigin, ...options }: Partial<CacheOptions<ArchiveResult>> & { assetOrigin?: string } = {}) {
  const cache = new SnapshotCache<ArchiveResult>({
    maxEntries: 50, maxBytes: 32 * 1024 * 1024, ttlMs: 15 * 60 * 1000,
    concurrency: 2, maxPending: 8,
    size: result => Buffer.byteLength(JSON.stringify(result)),
    ...options,
  });
  return async (url: string, admitCapture?: () => void): Promise<ArchiveResult> => {
    const result = await cache.getOrCreate(archiveCacheKey(url),
      () => processArchive(url, assetOrigin, capture), admitCapture);
    return result.url === url ? result : { ...result, url };
  };
}

export const createArchive = createArchiveService(capturePage, {
  staleWhileRevalidateMs: (24 * 60 - 15) * 60 * 1000,
  refreshCooldownMs: 60_000,
  persistence: {
    path: process.env.ARCHIVE_CACHE_PATH || "archive-snapshots.db",
    maxEntries: 200, maxBytes: 128 * 1024 * 1024, validate: isArchiveResult,
  },
});

async function processArchive(url: string, assetProxyBaseUrl: string, capture: ArchiveCapture): Promise<ArchiveResult> {
  const startTime = Date.now();
  const captured = await capture(url);
  const { fullHTMLContent, pageData, cssSources } = captured;
  const baseUrl = pageData.baseUrl;
  const pageMetadata = pageData.metadata;
  const allCSS = cssSources.map(source => {
    const css = source.media ? `@media ${source.media} {\n${source.content}\n}` : source.content;
    return rewriteAssetUrlsInCSS(css, source.baseUrl, assetProxyBaseUrl);
  }).join("\n");
  const processedCSS = Buffer.byteLength(allCSS) <= MAX_CSS_BYTES ? allCSS : "";

  try {
    const { document, isXml } = takeParsedDocument(captured) ?? parseHtmlDocument(fullHTMLContent);
    const doctype = documentDoctypeText(document, isXml);

    cleanDocument(document);

    // Recover declarative lazy images without executing the site's loader.
    document.querySelectorAll("img, picture source").forEach(element => {
      for (const name of element.localName === "img" ? ["src", "srcset"] : ["srcset"]) {
        if (!element.getAttribute(name) && element.getAttribute(`data-${name}`)) {
          element.setAttribute(name, element.getAttribute(`data-${name}`)!);
        }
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
    document.querySelectorAll("a[href]").forEach((link: Element) => {
      const href = (link.getAttribute("href") || "").trim();
      if (!href) return;
      if (href.startsWith("#")) {
        link.setAttribute("href", href);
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
    const extractionTime = Date.now() - startTime;
    console.log(`📦 Archive: ${url} | ${extractionTime}ms`);

    return {
      html: cleanHTML,
      css: processedCSS,
      textContent,
      title: pageMetadata.title,
      author: pageMetadata.author || "",
      publishedTime: pageMetadata.publishedTime || "",
      domain: pageMetadata.domain,
      url,
      resolvedUrl: pageMetadata.url,
      frameable: Boolean((pageData as { frameable?: boolean }).frameable),
      hasCanvas: Boolean((pageData as { hasCanvas?: boolean }).hasCanvas),
      extractionTime,
      contentSize: cleanHTML.length,
      htmlAttrs: extractRootAttributes(document.documentElement),
      bodyAttrs: extractRootAttributes(document.body),
    };
  } catch (error) {
    console.error("❌ Error creating archive:", error);
    throw error;
  }
}
