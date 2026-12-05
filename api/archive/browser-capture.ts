import {
  collectCssImports,
  flattenCapturedStylesheets,
  MAX_CSS_IMPORT_DEPTH,
} from "@/api/archive/captured-css";
import {
  attachParsedDocument,
  decodeCssBytes,
  decodeHtmlBytes,
  documentDoctypeText,
  parseHtmlDocument,
} from "@/api/archive/html-dom";
import {
  ArchiveFetchError,
  fetchPublicResource,
  type PublicFetcher,
  type PublicResource,
} from "@/api/archive/public-fetch";

const MAX_CSS_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_REQUESTS = 40;
const TIMEOUT_MS = 12_000;
const STYLESHEET_TIMEOUT_MS = 2_500;
const MAX_NETWORK_CONCURRENCY = 4;

function frameAncestorsAllows(directiveSources: string[], parentOrigin: string): boolean {
  const parent = new URL(parentOrigin);
  for (const raw of directiveSources) {
    const token = raw.trim().toLowerCase();
    if (!token || token === "'none'" || token === "'self'") continue;
    if (token === "*" || token === "https:" || token === parent.origin) return true;
    if (token.startsWith("https://*.")) {
      const suffix = token.slice("https://*".length);
      if (parent.protocol === "https:" && parent.hostname.endsWith(suffix) && parent.hostname.length > suffix.length) {
        return true;
      }
    }
  }
  return false;
}

export function isFrameableBy(headers: Headers, parentOrigin = "https://henry.ink"): boolean {
  const cspHeader = headers.get("content-security-policy");
  let sawFrameAncestors = false;
  if (cspHeader) {
    for (const policy of cspHeader.split(",")) {
      for (const directive of policy.split(";")) {
        const parts = directive.trim().split(/\s+/).filter(Boolean);
        if (parts[0]?.toLowerCase() !== "frame-ancestors") continue;
        sawFrameAncestors = true;
        if (!frameAncestorsAllows(parts.slice(1), parentOrigin)) return false;
      }
    }
  }
  if (sawFrameAncestors) return true;
  const xfo = (headers.get("x-frame-options") || "").trim();
  return xfo === "";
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
        allowHttp: true, maxBytes,
        timeoutMs: kind === "stylesheet" ? STYLESHEET_TIMEOUT_MS : TIMEOUT_MS,
        signal, onBytes,
        accept: kind === "document" ? "text/html,application/xhtml+xml" : "text/css",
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

export async function capturePage(url: string, fetcher: PublicFetcher = fetchPublicResource) {
  const controller = new AbortController();
  const download = createCaptureDownloader(fetcher, controller);
  const sheets = new Map<string, PublicResource>();
  const inFlight = new Map<string, Promise<PublicResource | undefined>>();
  const minCrawledDepth = new Map<string, number>();
  const importsByUrl = new Map<string, string[]>();
  let requests = 1;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new ArchiveFetchError("Archive capture timeout", 504);
      controller.abort(error);
      reject(error);
    }, TIMEOUT_MS);
  });

  const fetchSheet = (sheetUrl: string): Promise<PublicResource | undefined> => {
    const existing = inFlight.get(sheetUrl);
    if (existing) return existing;
    const job = (async (): Promise<PublicResource | undefined> => {
      try {
        controller.signal.throwIfAborted();
        if (++requests > MAX_REQUESTS) {
          const error = new ArchiveFetchError("Too many page resources", 413);
          controller.abort(error);
          throw error;
        }
        const resource = await download(sheetUrl, "stylesheet");
        const mime = resource.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (resource.status !== 200 || mime !== "text/css") return undefined;
        const decoded = decodeCssBytes(resource.body, resource.headers.get("content-type"));
        const headers = new Headers(resource.headers);
        headers.set("content-type", "text/css; charset=utf-8");
        const normalized: PublicResource = { ...resource, headers, body: Buffer.from(decoded) };
        inFlight.set(normalized.url, Promise.resolve(normalized));
        sheets.set(sheetUrl, normalized);
        sheets.set(normalized.url, normalized);
        return normalized;
      } catch (error) {
        if (error instanceof ArchiveFetchError && error.status === 413) {
          controller.abort(error);
          throw error;
        }
        if (controller.signal.aborted) throw controller.signal.reason ?? error;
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
        childResource.body.toString(),
        childResource.url,
        nextDepth,
        new Set([...ancestors, childResource.url]),
        childResource.url,
      );
    }));
  };

  const capture = async () => {
    const initial = await download(url, "document");
    const initialMime = initial.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (initialMime !== "text/html" && initialMime !== "application/xhtml+xml") {
      throw new ArchiveFetchError("URL did not return an HTML document", 415);
    }
    if (initial.status < 200 || initial.status >= 300) throw new ArchiveFetchError("Page upstream returned an error");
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

    await Promise.all(rawSources.map(async source => {
      if (source.url) {
        const resource = await fetchSheet(source.url);
        if (!resource) return;
        if (0 < (minCrawledDepth.get(resource.url) ?? Infinity)) {
          minCrawledDepth.set(resource.url, 0);
          await crawlImports(resource.body.toString(), resource.url, 0, new Set([resource.url]), resource.url);
        }
      } else if (source.content) {
        await crawlImports(source.content, baseUrl, 0, new Set([baseUrl]));
      }
    }));

    const pageData = {
      baseUrl,
      cssSources: rawSources,
      frameable: isFrameableBy(initial.headers),
      hasCanvas: Boolean(document.querySelector("canvas")),
      metadata: {
        title: meta("og:title") || document.title,
        author: meta("author") || meta("article:author"),
        publishedTime:
          meta("article:published_time") ||
          meta("article:published") ||
          meta("datePublished") ||
          meta("publish_date") ||
          document.querySelector("time[datetime]")?.getAttribute("datetime") ||
          "",
        domain: finalUrl.hostname.replace(/^www\./, ""),
        url: finalUrl.href,
      },
      htmlAttrs: {
        class: document.documentElement?.getAttribute("class") || "",
        style: document.documentElement?.getAttribute("style") || "",
        lang: document.documentElement?.getAttribute("lang") || "",
      },
      bodyAttrs: {
        class: document.body?.getAttribute("class") || "",
        style: document.body?.getAttribute("style") || "",
      },
    };

    const cssSources = await flattenCapturedStylesheets(
      rawSources.map(source => {
        const resource = source.url ? sheets.get(source.url) : undefined;
        return {
          content: source.url ? resource?.body.toString() || "" : source.content,
          baseUrl: resource?.url || baseUrl,
          media: source.media,
        };
      }),
      sheets,
    );

    const captured = { fullHTMLContent, pageData, cssSources };
    attachParsedDocument(captured, parsed);
    return captured;
  };

  try {
    return await Promise.race([capture(), deadline]);
  } finally {
    clearTimeout(timer!);
    controller.abort();
  }
}
