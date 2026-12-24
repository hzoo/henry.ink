import { bundleAsync, type Image, type Url } from "lightningcss";
import { transform } from "@/api/archive/css-parser";
import { decodeCssBytes } from "@/api/archive/html-dom";
import type { PublicResource } from "@/api/archive/public-fetch";

export interface CapturedCssSource {
  content: string;
  baseUrl: string;
  media: string;
  rewritten?: boolean;
}

export interface FlattenCssOptions {
  rewriteUrl?: (rawUrl: string, baseUrl: string) => string;
}

export type CapturedSheetResource = PublicResource & { decodedText?: string };

export const MAX_CSS_IMPORT_DEPTH = 8;
const MAX_EXPANSIONS = 128;
const MAX_BYTES = 2 * 1024 * 1024;

function httpUrl(value: string, baseUrl: string): string | undefined {
  try {
    const url = new URL(value, baseUrl);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return;
    return url.href;
  } catch { return; }
}

export function rewriteCssImageUrls(image: Image, onUrl: (value: Url) => Url): Image {
  if (image.type === "url") return { ...image, value: onUrl(image.value) };
  if (image.type === "image-set") {
    return {
      ...image,
      value: {
        ...image.value,
        options: image.value.options.map(option => ({ ...option, image: rewriteCssImageUrls(option.image, onUrl) })),
      },
    };
  }
  return image;
}

const MAYBE_IMPORT = /@(?:\s|\\)*i|@\\|\\40/i;

export function collectCssImports(css: string, baseUrl: string): string[] {
  if (!MAYBE_IMPORT.test(css) || Buffer.byteLength(css) > MAX_BYTES) return [];
  const urls: string[] = [];
  let namespace = false;
  try {
    transform({
      filename: "imports.css",
      code: Buffer.from(css),
      errorRecovery: true,
      visitor: {
        StyleSheet(sheet) { namespace = sheet.rules.some(rule => rule.type === "namespace"); },
        Rule: {
          import(rule) {
            if (namespace) return;
            const resolved = httpUrl(rule.value.url, baseUrl);
            if (resolved) urls.push(resolved);
          },
        },
      },
    });
  } catch { return []; }
  return namespace ? [] : urls;
}

// This is a closed, in-memory bundle: neither resolver callback can fetch or
// fall back to filesystem access. Repeated imports remain distinct applications.
export async function flattenCapturedStylesheets(
  sources: CapturedCssSource[],
  sheets: ReadonlyMap<string, CapturedSheetResource>,
  options: FlattenCssOptions = {},
): Promise<CapturedCssSource[]> {
  let inputBytes = 0;
  let outputBytes = 0;
  let expansions = 0;
  const result: CapturedCssSource[] = [];
  for (const source of sources) {
    // Only apply final asset-proxy rewriting directly when there is no outer
    // media string; untrusted media wrappers must still run through the URL pass.
    const directRewrite = !source.media ? options.rewriteUrl : undefined;
    const visitUrlFor = (baseUrl: string) => directRewrite
      ? (value: Url): Url => ({ ...value, url: directRewrite(value.url, baseUrl) })
      : (value: Url): Url => {
          if (value.url.startsWith("#") || value.url.startsWith("data:")) return value;
          return { ...value, url: httpUrl(value.url, baseUrl) || "about:blank" };
        };

    const makeOut = (content: string): CapturedCssSource => ({
      content,
      baseUrl: source.baseUrl,
      media: source.media,
      ...(directRewrite ? { rewritten: true } : {}),
    });

    if (!MAYBE_IMPORT.test(source.content)) {
      if (directRewrite && !source.content.trim()) {
        result.push(makeOut(""));
        continue;
      }
      const bytes = Buffer.byteLength(source.content);
      if (inputBytes + bytes > MAX_BYTES) {
        result.push(makeOut(""));
        continue;
      }
      inputBytes += bytes;
      let content = source.content;
      if (directRewrite) {
        const visitUrl = visitUrlFor(source.baseUrl);
        try {
          content = transform({
            filename: "assets.css",
            code: Buffer.from(source.content),
            errorRecovery: true,
            visitor: {
              Url: visitUrl,
              ImageExit(image) {
                if (image.type === "image-set") return rewriteCssImageUrls(image, visitUrl);
              },
              Rule: { import() { return []; } },
            },
          }).code.toString();
        } catch {
          content = "";
        }
      }
      const outBytes = Buffer.byteLength(content);
      if (outputBytes + outBytes > MAX_BYTES) result.push(makeOut(""));
      else {
        outputBytes += outBytes;
        result.push(makeOut(content));
      }
      continue;
    }
    type Node = { content: string; baseUrl: string; depth: number; ancestors: ReadonlySet<string> };
    const nodes = new Map<string, Node>();
    const root = "captured-root.css";
    let omitted = 0;
    const omit = () => `captured-omitted-${++omitted}.css`;
    nodes.set(root, { ...source, depth: 0, ancestors: new Set([source.baseUrl]) });
    let rootHasImports = false;
    let rootAccepted = false;
    try {
      const read = (filename: string): string => {
        const node = nodes.get(filename);
        if (!node) return "";
        const bytes = Buffer.byteLength(node.content);
        if (inputBytes + bytes > MAX_BYTES) return "";
        inputBytes += bytes;
        let namespace = false;
        let hasImports = false;
        const visitUrl = visitUrlFor(node.baseUrl);
        let prepared;
        try { prepared = transform({
          filename,
          code: Buffer.from(node.content),
          errorRecovery: true,
          visitor: {
            StyleSheet(sheet) { namespace = sheet.rules.some(rule => rule.type === "namespace"); },
            Rule: {
              import() {
                hasImports = true;
                // A namespace is sheet-local; merging it could change selectors.
                if (namespace) return [];
              },
            },
            Url: visitUrl,
            ImageExit(image) {
              if (image.type === "image-set") return rewriteCssImageUrls(image, visitUrl);
            },
          },
        }); } catch { return ""; }
        if (filename === root) {
          rootHasImports = hasImports || prepared.warnings.length > 0;
          rootAccepted = true;
        } else if (namespace) return "";
        return prepared.code.toString();
      };
      // Parse once to discover real imports (including escaped at-keywords).
      // Most sheets need no bundle; reuse preparation when imports do exist.
      const preparedRoot = read(root);
      const bundled = rootHasImports ? await bundleAsync({
        filename: root,
        resolver: {
          read: filename => filename === root ? preparedRoot : read(filename),
          resolve(specifier, filename) {
            const parent = nodes.get(filename);
            if (!parent || parent.depth >= MAX_CSS_IMPORT_DEPTH || expansions >= MAX_EXPANSIONS) return omit();
            const url = httpUrl(specifier, parent.baseUrl);
            const resource = url ? sheets.get(url) : undefined;
            if (!resource || !httpUrl(resource.url, resource.url) || parent.ancestors.has(resource.url)) return omit();
            const rawContentType = resource.headers.get("content-type");
            if (resource.status !== 200 || rawContentType?.split(";")[0].trim().toLowerCase() !== "text/css") return omit();
            const child = `captured-${++expansions}.css`;
            nodes.set(child, {
              content: resource.decodedText ?? decodeCssBytes(resource.body, rawContentType),
              baseUrl: resource.url,
              depth: parent.depth + 1,
              ancestors: new Set([...parent.ancestors, resource.url]),
            });
            return child;
          },
        },
      }) : undefined;
      const content = rootAccepted
        ? (bundled ? bundled.code.toString() : (directRewrite ? preparedRoot : source.content))
        : "";
      const bytes = Buffer.byteLength(content);
      if (outputBytes + bytes > MAX_BYTES) result.push(makeOut(""));
      else {
        outputBytes += bytes;
        result.push(makeOut(content));
      }
    } catch {
      // Unsupported CSS must not leave a live @import in the archive.
      result.push(makeOut(""));
    }
  }
  return result;
}
