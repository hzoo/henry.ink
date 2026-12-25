import {
  collectCssImports,
  flattenCapturedStylesheets,
  MAX_CSS_IMPORT_DEPTH,
  type CapturedSheetResource,
  type FlattenCssOptions,
} from "@/api/archive/captured-css";
import {
  decodeCssBytes,
  decodeHtmlBytes,
  documentDoctypeText,
  parseHtmlDocument,
  type ParsedHtmlDocument,
} from "@/api/archive/html-dom";
import {
  ArchiveFetchError,
  fetchPublicResource,
  type PublicFetcher,
  type PublicResource,
} from "@/api/archive/public-fetch";
import { htmlScriptBodyFilter } from "@/api/archive/script-filter";

export const MAX_CSS_BYTES = 2 * 1024 * 1024;
export const MAX_PAGE_BYTES = 6 * 1024 * 1024;
const MAX_PAGE_STREAM_BYTES = 16 * 1024 * 1024;
const MAX_REQUESTS = 40;
const TIMEOUT_MS = 12_000;
const STYLESHEET_TIMEOUT_MS = 2_500;
const STYLES_TIMEOUT_MS = 4_000;
const PROCESSING_RESERVE_MS = 1_000;
const MAX_NETWORK_CONCURRENCY = 4;

const NON_EXECUTABLE_SCRIPT_TYPES = new Set([
  "application/ld+json",
  "application/json",
  "speculationrules",
  "importmap",
]);

function hasActiveContent(document: Document): boolean {
  if (document.querySelector("canvas, iframe, object, embed, video, audio")) return true;
  for (const script of document.querySelectorAll("script")) {
    const type = (script.getAttribute("type") || "").split(";")[0].trim().toLowerCase();
    if (!NON_EXECUTABLE_SCRIPT_TYPES.has(type)) return true;
  }
  return false;
}

export function createCaptureDownloader(fetcher: PublicFetcher, controller: AbortController) {
  const signal = controller.signal;
  let active = 0;
  let totalBytes = 0;
  let cssBytes = 0;
  const waiting: Array<{ resolve: () => void; reject: (reason: unknown) => void }> = [];
  const listeners = new AbortController();
  signal.addEventListener("abort", () => {
    for (const waiter of waiting.splice(0)) waiter.reject(signal.reason);
    listeners.abort();
  }, { once: true, signal: listeners.signal });

  function acquire(): Promise<void> {
    signal.throwIfAborted();
    if (active < MAX_NETWORK_CONCURRENCY) {
      active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  }

  function release() {
    const next = waiting.shift();
    // Transfer the reserved slot directly so a new caller cannot steal it.
    if (next) next.resolve();
    else active--;
  }

  return async (url: string, kind: "document" | "stylesheet"): Promise<PublicResource> => {
    await acquire();
    const maxBytes = kind === "document" ? MAX_PAGE_BYTES : MAX_CSS_BYTES;
    let reportedBytes = 0;
    const onBytes = (bytes: number) => {
      signal.throwIfAborted();
      reportedBytes += bytes;
      totalBytes += bytes;
      if (kind === "stylesheet") cssBytes += bytes;
      let error: ArchiveFetchError | undefined;
      if (reportedBytes > maxBytes) error = new ArchiveFetchError("Resource too large", 413);
      else if (totalBytes > MAX_PAGE_BYTES + MAX_CSS_BYTES) error = new ArchiveFetchError("Page resources too large", 413);
      else if (cssBytes > MAX_CSS_BYTES) error = new ArchiveFetchError("Page stylesheets too large", 413);
      if (error) {
        controller.abort(error);
        throw error;
      }
    };
    try {
      signal.throwIfAborted();
      const resource = await fetcher(url, {
        maxBytes,
        timeoutMs: kind === "stylesheet" ? STYLESHEET_TIMEOUT_MS : TIMEOUT_MS,
        signal, onBytes,
        accept: kind === "document" ? "text/html,application/xhtml+xml" : "text/css",
        ...(kind === "document" ? { filter: htmlScriptBodyFilter, maxInputBytes: MAX_PAGE_STREAM_BYTES } : {}),
      });
      signal.throwIfAborted();
      // Test/custom fetchers may report no chunks (or only part of the body).
      // Charge the remainder, never double-count bytes reported during reading.
      if (resource.body.length > reportedBytes) onBytes(resource.body.length - reportedBytes);
      return resource;
    } catch (error) {
      if (error instanceof ArchiveFetchError && error.status === 413) controller.abort(error);
      throw signal.aborted ? signal.reason : error;
    } finally {
      release();
    }
  };
}

function resolveDocumentBaseUrl(document: Document, fallbackUrl: string): string {
  const base = document.querySelector("base[href]");
  if (!base || base.namespaceURI !== "http://www.w3.org/1999/xhtml") return fallbackUrl;
  try {
    const candidate = new URL(base.getAttribute("href") || "", fallbackUrl);
    if ((candidate.protocol === "http:" || candidate.protocol === "https:") && !candidate.username && !candidate.password) {
      return candidate.href;
    }
  } catch {}
  return fallbackUrl;
}

export async function capturePage(
  url: string,
  fetcher: PublicFetcher = fetchPublicResource,
  options: FlattenCssOptions = {},
) {
  const controller = new AbortController();
  const styles = new AbortController();
  const downloadDocument = createCaptureDownloader(fetcher, controller);
  const downloadStylesheet = createCaptureDownloader(fetcher, styles);
  const startedAt = performance.now();
  const sheets = new Map<string, CapturedSheetResource>();
  const inFlight = new Map<string, Promise<CapturedSheetResource | undefined>>();
  const minCrawledDepth = new Map<string, number>();
  const importsByUrl = new Map<string, string[]>();
  let requests = 1;
  let stylesMissing = false;
  let timer: ReturnType<typeof setTimeout>;
  let stylesTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new ArchiveFetchError("Archive capture timeout", 504);
      controller.abort(error);
      reject(error);
    }, TIMEOUT_MS);
  });

  const fetchSheet = (sheetUrl: string): Promise<CapturedSheetResource | undefined> => {
    const existing = inFlight.get(sheetUrl);
    if (existing) return existing;
    const job = (async (): Promise<CapturedSheetResource | undefined> => {
      try {
        styles.signal.throwIfAborted();
        if (++requests > MAX_REQUESTS) return undefined;
        const resource = await downloadStylesheet(sheetUrl, "stylesheet");
        if (resource.status >= 500 || resource.status === 429) stylesMissing = true;
        const mime = resource.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (resource.status !== 200 || mime !== "text/css") return undefined;
        const decoded = decodeCssBytes(resource.body, resource.headers.get("content-type"));
        const normalized: CapturedSheetResource = { ...resource, decodedText: decoded };
        inFlight.set(normalized.url, Promise.resolve(normalized));
        sheets.set(sheetUrl, normalized);
        sheets.set(normalized.url, normalized);
        return normalized;
      } catch (error) {
        if (!(error instanceof ArchiveFetchError) || error.status >= 500) stylesMissing = true;
        return undefined;
      }
    })();
    inFlight.set(sheetUrl, job);
    return job;
  };

  const crawlImports = async (
    cssText: string,
    sheetBaseUrl: string,
    depth: number,
    ancestors: ReadonlySet<string>,
    cacheKey?: string,
  ): Promise<void> => {
    if (depth >= MAX_CSS_IMPORT_DEPTH) return;
    let childUrls = cacheKey ? importsByUrl.get(cacheKey) : undefined;
    if (!childUrls) {
      childUrls = collectCssImports(cssText, sheetBaseUrl);
      if (cacheKey) importsByUrl.set(cacheKey, childUrls);
    }
    await Promise.all(childUrls.map(async childUrl => {
      const childResource = await fetchSheet(childUrl);
      if (!childResource || ancestors.has(childResource.url)) return;
      const nextDepth = depth + 1;
      if (nextDepth >= (minCrawledDepth.get(childResource.url) ?? Infinity)) return;
      minCrawledDepth.set(childResource.url, nextDepth);
      await crawlImports(
        childResource.decodedText ?? "",
        childResource.url,
        nextDepth,
        new Set([...ancestors, childResource.url]),
        childResource.url,
      );
    }));
  };

  const capture = async () => {
    const initial = await downloadDocument(url, "document");
    if (initial.status === 404 || initial.status === 410) throw new ArchiveFetchError("Page not found", 404);
    if (initial.status < 200 || initial.status >= 300) throw new ArchiveFetchError("Page upstream returned an error");
    const initialMime = initial.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (initialMime !== "text/html" && initialMime !== "application/xhtml+xml") {
      throw new ArchiveFetchError("URL did not return an HTML document", 415);
    }
    controller.signal.throwIfAborted();

    const decodedHtml = decodeHtmlBytes(initial.body, initial.headers.get("content-type"), initialMime);
    const parsed = parseHtmlDocument(decodedHtml, initialMime);
    const { document, isXml } = parsed;
    const fullHTMLContent = isXml
      ? documentDoctypeText(document, true) + (document.documentElement?.outerHTML || "")
      : decodedHtml;

    const baseUrl = resolveDocumentBaseUrl(document, initial.url);
    const finalUrl = new URL(initial.url);
    const meta = (name: string) =>
      document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content") || "";

    const rawSources: Array<{ url: string | null; content: string; media: string }> = [];
    let preferredTitle: string | null = null;
    for (const element of document.querySelectorAll("link, style")) {
      if (element.closest("body noscript")) continue;
      const rawType = (element.getAttribute("type") || "").trim().toLowerCase();
      if (element.localName === "link") {
        if (element.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
        const linkMime = rawType.split(";")[0].trim();
        if (linkMime && linkMime !== "text/css") continue;
        if (element.hasAttribute("disabled")) continue;
        const tokens = (element.getAttribute("rel") || "").toLowerCase().split(/[ \t\n\r\f]+/).filter(Boolean);
        if (!tokens.includes("stylesheet") || tokens.includes("alternate")) continue;
        const rawHref = (element.getAttribute("href") || "").trim();
        if (!rawHref) continue;
        let resolvedHref: string;
        try {
          const target = new URL(rawHref, baseUrl);
          if ((target.protocol !== "http:" && target.protocol !== "https:") || target.username || target.password) continue;
          resolvedHref = target.href;
        } catch { continue; }
        const title = element.getAttribute("title");
        if (title) {
          preferredTitle ??= title;
          if (title !== preferredTitle) continue;
        }
        const media = element.getAttribute("media") || "";
        if (/^\s*print\s*$/i.test(media)) continue;
        rawSources.push({ url: resolvedHref, content: "", media });
      } else if (element.localName === "style") {
        if (rawType && rawType !== "text/css") continue;
        const title = element.getAttribute("title");
        if (title) {
          preferredTitle ??= title;
          if (title !== preferredTitle) continue;
        }
        const media = element.getAttribute("media") || "";
        if (/^\s*print\s*$/i.test(media)) continue;
        rawSources.push({ url: null, content: element.textContent || "", media });
      }
    }

    const remainingMs = TIMEOUT_MS - PROCESSING_RESERVE_MS - (performance.now() - startedAt);
    stylesTimer = setTimeout(() => styles.abort(new ArchiveFetchError("Stylesheet timeout", 504)),
      Math.max(0, Math.min(STYLES_TIMEOUT_MS, remainingMs)));
    await Promise.all(rawSources.map(async source => {
      if (source.url) {
        const resource = await fetchSheet(source.url);
        if (!resource) return;
        if (0 < (minCrawledDepth.get(resource.url) ?? Infinity)) {
          minCrawledDepth.set(resource.url, 0);
          await crawlImports(resource.decodedText ?? "", resource.url, 0, new Set([resource.url]), resource.url);
        }
      } else if (source.content) {
        await crawlImports(source.content, baseUrl, 0, new Set([baseUrl]));
      }
    }));

    const pageData = {
      baseUrl,
      strippedScripts: hasActiveContent(document),
      ...(stylesMissing && { stylesMissing }),
      metadata: {
        title: meta("og:title") || document.title,
        url: finalUrl.href,
      },
    };

    const cssSources = await flattenCapturedStylesheets(
      rawSources.map(source => {
        const resource = source.url ? sheets.get(source.url) : undefined;
        return {
          content: source.url ? resource?.decodedText || "" : source.content,
          baseUrl: resource?.url || baseUrl,
          media: source.media,
        };
      }),
      sheets,
      options,
    );

    const captured: {
      fullHTMLContent: string;
      pageData: typeof pageData;
      cssSources: typeof cssSources;
      parsed?: ParsedHtmlDocument;
    } = { fullHTMLContent, pageData, cssSources };
    // Keep the live DOM non-enumerable so JSON baseline serialization ignores it.
    Object.defineProperty(captured, "parsed", { value: parsed, writable: true, configurable: true });
    return captured;
  };

  try {
    return await Promise.race([capture(), deadline]);
  } finally {
    clearTimeout(timer!);
    clearTimeout(stylesTimer);
    controller.abort();
    styles.abort();
  }
}
