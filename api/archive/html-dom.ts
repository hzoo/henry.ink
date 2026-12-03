import { getBOMEncoding, legacyHookDecode, normalizeEncoding } from "@exodus/bytes/encoding.js";
import createDOMPurify from "dompurify";
import { JSDOM, VirtualConsole } from "jsdom";
import { defaultTreeAdapter, parse as parse5Parse, type DefaultTreeAdapterMap, type TreeAdapter } from "parse5";
import { SaxesParser } from "saxes";
import { ArchiveFetchError } from "@/api/archive/public-fetch";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_DOM_DEPTH = 512;
const MAX_DOM_ELEMENTS = 100_000;
const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

const hostDom = new JSDOM("<!doctype html>", { virtualConsole: new VirtualConsole() });
const hostWindow = hostDom.window;
const domParser = new hostWindow.DOMParser();
export const purifier = createDOMPurify(hostWindow);

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    fatalUtf8.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function headerCharset(contentType: string | null): string | null {
  if (!contentType) return null;
  const match = /;\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]*))/i.exec(contentType);
  const raw = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
  return raw ? normalizeEncoding(raw) : null;
}

function normalizeEmbeddedCharset(raw: string): string | null {
  const encoding = normalizeEncoding(raw.trim());
  if (!encoding) return null;
  return encoding === "utf-16be" || encoding === "utf-16le" ? "utf-8" : encoding;
}

function sniffMetaCharset(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.subarray(0, 16_384)).toString("latin1").replace(/<!--[\s\S]*?-->/g, " ");
  for (const match of head.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = new Map<string, string>();
    for (const attr of match[1].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      const name = attr[1].toLowerCase();
      if (!attrs.has(name)) attrs.set(name, attr[2] ?? attr[3] ?? attr[4] ?? "");
    }
    const direct = attrs.get("charset");
    if (direct) {
      const encoding = normalizeEmbeddedCharset(direct);
      if (encoding) return encoding;
    }
    if (attrs.get("http-equiv")?.trim().toLowerCase() !== "content-type") continue;
    const content = attrs.get("content") ?? "";
    const sub = /\bcharset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"';]+))/i.exec(content);
    const subLabel = sub?.[1] ?? sub?.[2] ?? sub?.[3];
    if (subLabel) {
      const encoding = normalizeEmbeddedCharset(subLabel);
      if (encoding) return encoding;
    }
  }
  return null;
}

function sniffCssAtCharset(bytes: Uint8Array): string | null {
  const prefix = '@charset "';
  if (bytes.byteLength < prefix.length + 2) return null;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix.charCodeAt(i)) return null;
  }
  const limit = Math.min(bytes.byteLength - 1, 128);
  for (let end = prefix.length; end < limit; end++) {
    if (bytes[end] === 0x22 && bytes[end + 1] === 0x3b) {
      const label = Buffer.from(bytes.subarray(prefix.length, end)).toString("latin1");
      return normalizeEmbeddedCharset(label);
    }
  }
  return null;
}

export function decodeHtmlBytes(bytes: Uint8Array, contentType: string | null, mime: string): string {
  const bom = getBOMEncoding(bytes);
  if (bom) return legacyHookDecode(bytes, bom);
  const transport = headerCharset(contentType);
  if (transport) return legacyHookDecode(bytes, transport);
  const isXml = mime === "application/xhtml+xml";
  if (!isXml) {
    const meta = sniffMetaCharset(bytes);
    if (meta) return legacyHookDecode(bytes, meta);
  }
  return legacyHookDecode(bytes, isXml || isValidUtf8(bytes) ? "utf-8" : "windows-1252");
}

export function decodeCssBytes(bytes: Uint8Array, contentType: string | null): string {
  const bom = getBOMEncoding(bytes);
  if (bom) return legacyHookDecode(bytes, bom);
  const transport = headerCharset(contentType);
  if (transport) return legacyHookDecode(bytes, transport);
  const rule = sniffCssAtCharset(bytes);
  if (rule) return legacyHookDecode(bytes, rule);
  return legacyHookDecode(bytes, isValidUtf8(bytes) ? "utf-8" : "windows-1252");
}

function assertHtmlComplexity(html: string): void {
  let depth = 0;
  let elements = 0;
  const treeAdapter: TreeAdapter<DefaultTreeAdapterMap> = {
    ...defaultTreeAdapter,
    createElement(tagName, namespaceURI, attrs) {
      if (++elements > MAX_DOM_ELEMENTS) throw new ArchiveFetchError("Page markup is too complex", 413);
      return defaultTreeAdapter.createElement(tagName, namespaceURI, attrs);
    },
    onItemPush(item) {
      if (++depth > MAX_DOM_DEPTH) throw new ArchiveFetchError("Page markup is too complex", 413);
      defaultTreeAdapter.onItemPush?.(item);
    },
    onItemPop(item, newTop) {
      depth--;
      defaultTreeAdapter.onItemPop?.(item, newTop);
    },
  };
  parse5Parse(html, { scriptingEnabled: false, treeAdapter });
}

function unclobberDocument(document: Document): void {
  const find = hostWindow.Document.prototype.querySelectorAll;
  for (const element of find.call(document, "embed[name], form[name], iframe[name], img[name], object[name], object[id]")) {
    for (const attribute of ["name", "id"]) {
      if ((element.getAttribute(attribute) || "") in hostWindow.Document.prototype) element.removeAttribute(attribute);
    }
  }
}

function parseXhtmlDocument(xhtml: string): Document | null {
  if (/<!ENTITY\b/i.test(xhtml)) throw new ArchiveFetchError("XML entity declarations are not allowed", 415);
  const document = hostWindow.document.implementation.createHTMLDocument("");
  while (document.firstChild) document.removeChild(document.firstChild);
  const parser = new SaxesParser({ xmlns: true, position: false });
  const stack: Element[] = [];
  let depth = 0;
  let elements = 0;
  let attributes = 0;

  parser.on("doctype", doctype => {
    if (doctype.includes("[") || /<!ENTITY\b/i.test(doctype)) {
      throw new ArchiveFetchError("XML entity declarations are not allowed", 415);
    }
  });
  parser.on("opentagstart", () => {
    if (++depth > MAX_DOM_DEPTH || ++elements > MAX_DOM_ELEMENTS) {
      throw new ArchiveFetchError("Page markup is too complex", 413);
    }
    attributes = 0;
  });
  parser.on("attribute", () => {
    if (++attributes > 256) throw new ArchiveFetchError("Page markup is too complex", 413);
  });
  parser.on("opentag", tag => {
    if (elements === 1 && (tag.local !== "html" || tag.uri !== XHTML_NS)) {
      throw new Error("Non-XHTML root");
    }
    const ns = tag.uri || XHTML_NS;
    const element = ns === XHTML_NS ? document.createElement(tag.local) : document.createElementNS(ns, tag.local);
    for (const attr of Object.values(tag.attributes)) {
      if (attr.local === "xmlns" || attr.prefix === "xmlns") continue;
      if (attr.uri && attr.prefix) element.setAttributeNS(attr.uri, `${attr.prefix}:${attr.local}`, attr.value);
      else element.setAttribute(attr.local, attr.value);
    }
    const parent = stack[stack.length - 1];
    if (parent) parent.appendChild(element);
    else document.appendChild(element);
    stack.push(element);
  });
  parser.on("text", text => {
    if (text && stack.length > 0) stack[stack.length - 1].appendChild(document.createTextNode(text));
  });
  parser.on("cdata", cdata => {
    if (cdata && stack.length > 0) stack[stack.length - 1].appendChild(document.createTextNode(cdata));
  });
  parser.on("closetag", () => {
    depth--;
    stack.pop();
  });

  try {
    parser.write(xhtml).close();
    if (!document.documentElement) return null;
    unclobberDocument(document);
    return document;
  } catch (error) {
    if (error instanceof ArchiveFetchError) throw error;
    return null;
  }
}

export interface ParsedHtmlDocument {
  document: Document;
  isXml: boolean;
}

export function parseHtmlDocument(html: string, mime = "text/html"): ParsedHtmlDocument {
  if (mime === "application/xhtml+xml") {
    const xmlDoc = parseXhtmlDocument(html);
    if (xmlDoc) return { document: xmlDoc, isXml: true };
  }
  assertHtmlComplexity(html);
  const document = domParser.parseFromString(html, "text/html");
  unclobberDocument(document);
  return { document, isXml: false };
}

export function documentDoctypeText(document: Document, isXml = false): string {
  if (isXml) return "<!doctype html>";
  const dt = document.doctype;
  if (!dt) return "";
  const pub = dt.publicId ? ` PUBLIC "${dt.publicId}"` : dt.systemId ? " SYSTEM" : "";
  const sys = dt.systemId ? ` "${dt.systemId}"` : "";
  return `<!DOCTYPE ${dt.name}${pub}${sys}>`;
}

const parsedDocuments = new WeakMap<object, ParsedHtmlDocument>();

export function attachParsedDocument(carrier: object, parsed: ParsedHtmlDocument): void {
  parsedDocuments.set(carrier, parsed);
}

export function takeParsedDocument(carrier: object): ParsedHtmlDocument | undefined {
  const parsed = parsedDocuments.get(carrier);
  if (parsed) parsedDocuments.delete(carrier);
  return parsed;
}
