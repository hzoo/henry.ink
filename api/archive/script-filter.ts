const enum State {
  Data,
  TagOpen,
  TagName,
  Attrs,
  AfterEquals,
  Quoted,
  Unquoted,
  MarkupDeclaration,
  CdataOpen,
  Cdata,
  CommentOpen,
  CommentStart,
  CommentStartDash,
  Comment,
  CommentEndDash,
  CommentEnd,
  CommentEndBang,
  Bogus,
  RawText,
  Plaintext,
  Script,
  ScriptLessThan,
  ScriptEndTag,
  ScriptEscapeStart,
  ScriptEscaped,
  ScriptEscapedDash,
  ScriptEscapedDashDash,
  ScriptEscapedLessThan,
  ScriptEscapedEndTag,
  ScriptDoubleEscapeStart,
  ScriptDoubleEscaped,
  ScriptDoubleEscapedDash,
  ScriptDoubleEscapedDashDash,
  ScriptDoubleEscapedLessThan,
  ScriptDoubleEscapeEnd,
}

const LT = 0x3c, GT = 0x3e, SLASH = 0x2f, BANG = 0x21, DASH = 0x2d, EQUALS = 0x3d, QUESTION = 0x3f;
const RAW_TEXT = new Set(["style", "xmp", "iframe", "noembed", "noframes", "textarea", "title"]);
const SCRIPT = "script";
const CDATA_OPEN = "[CDATA[";
const MAX_NAME = 16;
const MAX_DEPTH = 512;
const VOID = new Set(["area", "base", "basefont", "bgsound", "br", "col", "embed", "frame", "hr", "image", "img", "input",
  "keygen", "link", "meta", "param", "source", "track", "wbr"]);
const EXITS_FOREIGN = new Set(["b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em",
  "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol",
  "p", "pre", "ruby", "s", "small", "span", "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var"]);
const CLOSES_P = new Set(["address", "article", "aside", "blockquote", "center", "details", "dialog", "dir", "div", "dl",
  "fieldset", "figcaption", "figure", "footer", "header", "hgroup", "main", "menu", "nav", "ol", "p", "search", "section",
  "summary", "ul", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "listing", "form", "plaintext", "table", "hr", "xmp"]);
const TABLE = new Set(["caption", "col", "colgroup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "template"]);
const UNTRACKED = new Set([...TABLE, "select", "frameset", "body", "html", "head", "form", "option", "optgroup", "rb",
  "rp", "rt", "rtc", "li", "dd", "dt", "a", "nobr", "button", "h1", "h2", "h3", "h4", "h5", "h6"]);
const MATHML_TEXT = new Set(["mi", "mo", "mn", "ms", "mtext"]);
const SVG_HTML = new Set(["foreignobject", "desc", "title"]);
const FONT_EXIT = new Set(["color", "face", "size"]);

const enum Ns { Html, Svg, Math }
const enum Point { None, Html, Text }
type Frame = { ns: Ns; name: string; point: Point };
const END_SCRIPT = Buffer.from("</script");

const isSpace = (byte: number) => byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d;
const isAlpha = (byte: number) => (byte | 0x20) >= 0x61 && (byte | 0x20) <= 0x7a;
const lower = (byte: number) => String.fromCharCode(isAlpha(byte) ? byte | 0x20 : byte);
const ends = (byte: number) => isSpace(byte) || byte === SLASH || byte === GT;

/**
 * Drops the contents of HTML <script> elements from a byte stream while keeping
 * their tags. Follows the HTML tokenizer's states for tags, comments, raw-text
 * elements and script data, so it finds the same element boundaries a parser
 * would in ASCII-compatible encodings.
 */
export function createScriptBodyFilter(): (chunk: Uint8Array) => Buffer {
  let state = State.Data;
  let quote = 0;
  let name = "";
  let endTag = false;
  let rawName = "";
  let rawMatch = -1;
  let buffer = "";
  let dashes = 0;
  let selfClosing = false;
  let rawEnd = false;
  let attributeName = false;
  let attribute = "";
  let inAttributeName = false;
  let fontExit = false;
  let encodingSeen = false;
  let encodingPending = false;
  let encoding: string | undefined;
  let capture = false;
  let unsure = false;
  let longName = false;
  let inSelect = false;
  const open: Frame[] = [];
  let match = 0;

  return chunk => {
    const kept: Buffer[] = [];
    let from = 0;
    const view = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const enterScript = (at: number) => {
      kept.push(view.subarray(from, at + 1));
      state = State.Script;
    };
    const leaveScript = (at: number) => {
      kept.push(END_SCRIPT);
      from = at;
      name = SCRIPT;
      endTag = true;
      state = State.TagName;
    };

    for (let i = 0; i < view.length; i++) {
      const byte = view[i];
      switch (state) {
        case State.Data: {
          const next = view.indexOf(LT, i);
          if (next < 0) { i = view.length; break; }
          i = next;
          state = State.TagOpen;
          break;
        }
        case State.TagOpen:
          if (isAlpha(byte)) startTag();
          longName = false;
          if (endTag) {
            if (isAlpha(byte)) { name = lower(byte); state = State.TagName; }
            else { endTag = false; state = byte === GT ? State.Data : State.Bogus; if (byte !== GT) i--; }
          } else if (byte === BANG) state = State.MarkupDeclaration;
          else if (byte === QUESTION) state = State.Bogus;
          else if (byte === SLASH) endTag = true;
          else if (isAlpha(byte)) { name = lower(byte); state = State.TagName; }
          else { state = State.Data; i--; }
          break;
        case State.TagName:
          if (isSpace(byte) || byte === SLASH) { state = State.Attrs; attributeName = false; selfClosing = byte === SLASH; }
          else if (byte === GT) { selfClosing = false; if (closeTag()) enterScript(i); }
          else if (name.length < MAX_NAME) name += lower(byte);
          else longName = true;
          break;
        case State.Attrs:
          if (byte === GT) { endAttributeName(); if (closeTag()) enterScript(i); break; }
          selfClosing = byte === SLASH;
          if (byte === EQUALS && attributeName) {
            endAttributeName();
            capture = encodingPending;
            encodingPending = false;
            if (capture) encoding = "";
            state = State.AfterEquals;
          } else if (byte === SLASH || isSpace(byte)) {
            endAttributeName();
            if (byte === SLASH) attributeName = false;
          } else {
            if (!inAttributeName) { encodingPending = false; attribute = ""; inAttributeName = true; }
            if (attribute.length < MAX_NAME) attribute += lower(byte);
            attributeName = true;
          }
          break;
        case State.AfterEquals:
          if (byte === 0x22 || byte === 0x27) { quote = byte; state = State.Quoted; }
          else if (byte === GT) { selfClosing = false; capture = false; if (closeTag()) enterScript(i); }
          else if (!isSpace(byte)) { state = State.Unquoted; captureValue(byte); }
          break;
        case State.Quoted:
          if (byte === quote) { state = State.Attrs; attributeName = false; selfClosing = false; capture = false; }
          else captureValue(byte);
          break;
        case State.Unquoted:
          if (isSpace(byte)) { state = State.Attrs; attributeName = false; selfClosing = false; capture = false; }
          else if (byte === GT) { selfClosing = false; capture = false; if (closeTag()) enterScript(i); }
          else captureValue(byte);
          break;
        case State.MarkupDeclaration:
          if (byte === DASH) state = State.CommentOpen;
          else if (inForeignNode() && byte === 0x5b) { match = 1; state = State.CdataOpen; }
          else { state = State.Bogus; i--; }
          break;
        case State.CdataOpen:
          if (byte !== CDATA_OPEN.charCodeAt(match)) { state = State.Bogus; i--; }
          else if (++match === CDATA_OPEN.length) { match = 0; state = State.Cdata; }
          break;
        case State.Cdata:
          if (byte === 0x5d) match = Math.min(match + 1, 2);
          else if (byte === GT && match === 2) state = State.Data;
          else match = 0;
          break;
        case State.CommentOpen:
          if (byte === DASH) state = State.CommentStart;
          else { state = State.Bogus; i--; }
          break;
        case State.CommentStart:
          state = byte === DASH ? State.CommentStartDash : byte === GT ? State.Data : State.Comment;
          break;
        case State.CommentStartDash:
          state = byte === DASH ? State.CommentEnd : byte === GT ? State.Data : State.Comment;
          break;
        case State.Comment:
          if (byte === DASH) state = State.CommentEndDash;
          break;
        case State.CommentEndDash:
          state = byte === DASH ? State.CommentEnd : State.Comment;
          break;
        case State.CommentEnd:
          if (byte === GT) state = State.Data;
          else if (byte === BANG) state = State.CommentEndBang;
          else if (byte !== DASH) state = State.Comment;
          break;
        case State.CommentEndBang:
          state = byte === DASH ? State.CommentEndDash : byte === GT ? State.Data : State.Comment;
          break;
        case State.Bogus:
          if (byte === GT) state = State.Data;
          break;
        case State.RawText:
          if (rawMatch < 0) { if (byte === LT) rawMatch = 0; }
          else if (rawMatch === 0) rawMatch = byte === SLASH ? 1 : byte === LT ? 0 : -1;
          else if (rawMatch - 1 < rawName.length) {
            rawMatch = lower(byte) === rawName[rawMatch - 1] ? rawMatch + 1 : byte === LT ? 0 : -1;
          } else if (ends(byte)) {
            name = rawName;
            endTag = true;
            rawEnd = true;
            state = State.TagName;
            rawMatch = -1;
            i--;
          } else rawMatch = byte === LT ? 0 : -1;
          break;
        case State.Plaintext:
          i = view.length;
          break;
        case State.Script: {
          const next = view.indexOf(LT, i);
          if (next < 0) { i = view.length; from = i; break; }
          i = next;
          state = State.ScriptLessThan;
          break;
        }
        case State.ScriptLessThan:
          if (byte === SLASH) { buffer = ""; state = State.ScriptEndTag; }
          else if (byte === BANG) { dashes = 0; state = State.ScriptEscapeStart; }
          else { state = State.Script; i--; }
          break;
        case State.ScriptEndTag:
          if (buffer.length < SCRIPT.length && lower(byte) === SCRIPT[buffer.length]) buffer += SCRIPT[buffer.length];
          else if (buffer === SCRIPT && ends(byte)) leaveScript(i--);
          else { state = State.Script; i--; }
          break;
        case State.ScriptEscapeStart:
          if (byte === DASH && ++dashes === 2) state = State.ScriptEscapedDashDash;
          else if (byte !== DASH) { state = State.Script; i--; }
          break;
        case State.ScriptEscaped:
          if (byte === DASH) state = State.ScriptEscapedDash;
          else if (byte === LT) state = State.ScriptEscapedLessThan;
          break;
        case State.ScriptEscapedDash:
          if (byte === DASH) state = State.ScriptEscapedDashDash;
          else if (byte === LT) state = State.ScriptEscapedLessThan;
          else state = State.ScriptEscaped;
          break;
        case State.ScriptEscapedDashDash:
          if (byte === LT) state = State.ScriptEscapedLessThan;
          else if (byte === GT) state = State.Script;
          else if (byte !== DASH) state = State.ScriptEscaped;
          break;
        case State.ScriptEscapedLessThan:
          if (byte === SLASH) { buffer = ""; state = State.ScriptEscapedEndTag; }
          else if (isAlpha(byte)) { buffer = ""; state = State.ScriptDoubleEscapeStart; i--; }
          else { state = State.ScriptEscaped; i--; }
          break;
        case State.ScriptEscapedEndTag:
          if (buffer.length < SCRIPT.length && lower(byte) === SCRIPT[buffer.length]) buffer += SCRIPT[buffer.length];
          else if (buffer === SCRIPT && ends(byte)) leaveScript(i--);
          else { state = State.ScriptEscaped; i--; }
          break;
        case State.ScriptDoubleEscapeStart:
          if (ends(byte)) state = buffer === SCRIPT ? State.ScriptDoubleEscaped : State.ScriptEscaped;
          else if (isAlpha(byte)) { if (buffer.length < MAX_NAME) buffer += lower(byte); }
          else { state = State.ScriptEscaped; i--; }
          break;
        case State.ScriptDoubleEscaped:
          if (byte === DASH) state = State.ScriptDoubleEscapedDash;
          else if (byte === LT) state = State.ScriptDoubleEscapedLessThan;
          break;
        case State.ScriptDoubleEscapedDash:
          if (byte === DASH) state = State.ScriptDoubleEscapedDashDash;
          else if (byte === LT) state = State.ScriptDoubleEscapedLessThan;
          else state = State.ScriptDoubleEscaped;
          break;
        case State.ScriptDoubleEscapedDashDash:
          if (byte === LT) state = State.ScriptDoubleEscapedLessThan;
          else if (byte === GT) state = State.Script;
          else if (byte !== DASH) state = State.ScriptDoubleEscaped;
          break;
        case State.ScriptDoubleEscapedLessThan:
          if (byte === SLASH) { buffer = ""; state = State.ScriptDoubleEscapeEnd; }
          else { state = State.ScriptDoubleEscaped; i--; }
          break;
        case State.ScriptDoubleEscapeEnd:
          if (ends(byte)) state = buffer === SCRIPT ? State.ScriptEscaped : State.ScriptDoubleEscaped;
          else if (isAlpha(byte)) { if (buffer.length < MAX_NAME) buffer += lower(byte); }
          else { state = State.ScriptDoubleEscaped; i--; }
          break;
      }
    }
    if (!isScript(state)) kept.push(view.subarray(from));
    return kept.length === 1 ? kept[0] : Buffer.concat(kept);
  };

  function startTag() {
    attribute = "";
    inAttributeName = false;
    fontExit = false;
    encodingSeen = false;
    encodingPending = false;
    encoding = undefined;
    capture = false;
  }

  function endAttributeName() {
    if (!inAttributeName) return;
    inAttributeName = false;
    if (FONT_EXIT.has(attribute)) fontExit = true;
    if (attribute === "encoding" && !encodingSeen) { encodingSeen = true; encodingPending = true; encoding = ""; }
  }

  function captureValue(byte: number) {
    if (capture && encoding!.length < 32) encoding += lower(byte);
  }

  function closeTag(): boolean {
    const wasEnd = endTag;
    endTag = false;
    state = State.Data;
    if (longName && open.length) unsure = true;
    if (rawEnd) { rawEnd = false; return false; }
    if (inSelect) return selectToken(wasEnd);
    if (wasEnd) { endTagToken(); return false; }
    return startTagToken();
  }

  function inForeignNode(): boolean {
    const top = open.at(-1);
    return !!top && top.ns !== Ns.Html && top.point === Point.None;
  }

  function push(frame: Frame) {
    if (open.length >= MAX_DEPTH) unsure = true;
    else open.push(frame);
  }

  function popToHtmlOrIntegrationPoint() {
    while (inForeignNode()) open.pop();
  }

  function startTagToken(): boolean {
    const top = open.at(-1);
    const foreign = top && top.ns !== Ns.Html && (
      top.point === Point.Text ? name === "mglyph" || name === "malignmark"
      : top.point === Point.None && !(name === "svg" && top.name === "annotation-xml"));
    if (foreign) {
      if (!EXITS_FOREIGN.has(name) && !(name === "font" && fontExit)) {
        if (!selfClosing) push(foreignFrame(top.ns));
        return false;
      }
      popToHtmlOrIntegrationPoint();
    }
    if (name === "svg" || name === "math") {
      if (!selfClosing) push({ ns: name === "svg" ? Ns.Svg : Ns.Math, name, point: Point.None });
      return false;
    }
    if (name === "frameset") unsure = true;
    if (open.length) {
      if (UNTRACKED.has(name) || (CLOSES_P.has(name) && zoneHas("p"))) unsure = true;
      else if (name !== SCRIPT && name !== "plaintext" && !RAW_TEXT.has(name) && !VOID.has(name)) {
        push({ ns: Ns.Html, name, point: Point.None });
      }
    } else if (name === "select") inSelect = true;
    if (name === SCRIPT) return !unsure;
    if (name === "plaintext") state = State.Plaintext;
    else if (RAW_TEXT.has(name)) { rawName = name; rawMatch = -1; state = State.RawText; }
    return false;
  }

  function selectToken(wasEnd: boolean): boolean {
    if (TABLE.has(name)) unsure = true;
    if (wasEnd) {
      if (name === "select") inSelect = false;
      return false;
    }
    if (name === "select") { inSelect = false; return false; }
    if (name === "input" || name === "keygen" || name === "textarea") { inSelect = false; return startTagToken(); }
    return name === SCRIPT && !unsure;
  }

  function foreignFrame(ns: Ns): Frame {
    const point = ns === Ns.Svg ? (SVG_HTML.has(name) ? Point.Html : Point.None)
      : MATHML_TEXT.has(name) ? Point.Text
      : name === "annotation-xml" && (encoding === "text/html" || encoding === "application/xhtml+xml") ? Point.Html
      : Point.None;
    return { ns, name, point };
  }

  function zoneHas(tag: string): boolean {
    for (let i = open.length - 1; i >= 0 && open[i].ns === Ns.Html; i--) if (open[i].name === tag) return true;
    return false;
  }

  function endTagToken() {
    const top = open.at(-1);
    if (!top) return;
    if (TABLE.has(name)) { unsure = true; return; }
    if (top.ns === Ns.Html) return htmlEndTag();
    if (name === "p" || name === "br") { popToHtmlOrIntegrationPoint(); return htmlEndTag(); }
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].ns === Ns.Html) return htmlEndTag();
      if (open[i].name === name) { open.length = i; return; }
    }
    unsure = true;
  }

  function htmlEndTag() {
    for (let i = open.length - 1; i >= 0; i--) {
      const frame = open[i];
      if (frame.ns === Ns.Html) {
        if (frame.name === name) open.length = i;
        else {
          for (let j = i - 1; j >= 0 && open[j].ns === Ns.Html; j--) if (open[j].name === name) unsure = true;
        }
        return;
      }
      if (frame.point !== Point.None) return;
    }
    if (open.length) unsure = true;
  }
}

function isScript(state: State): boolean {
  return state >= State.Script;
}

/** The script body filter for an HTML response in an ASCII-compatible encoding. */
export function htmlScriptBodyFilter(contentType: string | undefined) {
  const [mime, ...params] = (contentType || "").toLowerCase().split(";").map(part => part.trim());
  if (mime !== "text/html") return undefined;
  const charset = params.find(param => param.startsWith("charset="))?.slice(8).replace(/["']/g, "");
  if (charset && /^(utf-16|iso-2022-|unicode)/.test(charset)) return undefined;
  const filter = createScriptBodyFilter();
  let first = true;
  let passthrough = false;
  return (chunk: Buffer) => {
    if (first) {
      first = false;
      passthrough = chunk.length >= 2 && ((chunk[0] === 0xfe && chunk[1] === 0xff) || (chunk[0] === 0xff && chunk[1] === 0xfe));
    }
    return passthrough ? chunk : filter(chunk);
  };
}
