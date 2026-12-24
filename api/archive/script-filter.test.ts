import { describe, expect, test } from "bun:test";
import { parse, serialize, type DefaultTreeAdapterMap } from "parse5";
import { createScriptBodyFilter, htmlScriptBodyFilter } from "@/api/archive/script-filter";

type Node = DefaultTreeAdapterMap["node"];

function withoutScriptText(html: string): string {
  const document = parse(html, { scriptingEnabled: false });
  const visit = (node: Node) => {
    if ("tagName" in node && node.tagName === "script") node.childNodes = [];
    if ("content" in node && node.content) visit(node.content as Node);
    if ("childNodes" in node) node.childNodes.forEach(visit);
  };
  visit(document);
  return serialize(document);
}

function filter(html: string, chunkSizes: number[] = []): string {
  const push = createScriptBodyFilter();
  const bytes = Buffer.from(html);
  const out: Buffer[] = [];
  let at = 0;
  for (let i = 0; at < bytes.length; i++) {
    const size = chunkSizes.length ? chunkSizes[i % chunkSizes.length] : bytes.length;
    out.push(push(bytes.subarray(at, at + size)));
    at += size;
  }
  return Buffer.concat(out).toString();
}

const expectSameDocument = (html: string, chunks?: number[]) =>
  expect(withoutScriptText(filter(html, chunks))).toBe(withoutScriptText(html));

describe("script body filter", () => {
  test("drops script bodies and keeps their tags", () => {
    const html = `<p>a</p><script type="module">if (a < b) document.write("</p>")</script><p>b</p>`;
    expect(filter(html)).toBe(`<p>a</p><script type="module"></script><p>b</p>`);
  });

  test.each([
    `<script>a="</scripty>";</script>after`,
    `<SCRIPT>x</SCRIPT >after`,
    `<script/>inside</script>after`,
    `<script><!--<script>x</script>y</script>after`,
    `<script><!-- x --></script>after`,
    `<script><!--<script>--></script>after`,
    `<a title="<script>">t</a><script>s</script>`,
    `<a title='x>'<script>y</script>`,
    `<a title=x"<script>"y>t</a>`,
    `<!-- <script> -->visible<script>hidden</script>`,
    `<!--><script>a</script>`,
    `<!---><script>a</script>`,
    `<!-- --!><script>a</script>`,
    `<title><script>t</script></title><script>s</script>`,
    `<textarea></textareax><script></textarea><script>s</script>`,
    `<style>p{} </style ><script>s</script>`,
    `<noscript><script>s</script></noscript>`,
    `</ script><script>s</script>`,
    `</><script>s</script>`,
    `<?xml x><script>s</script>`,
    `<!DOCTYPE html><script>s</script>`,
    `<script>never closed <p>`,
    `<plaintext><script>s</script>`,
    `<template><script>s</script></template>`,
    `<svg><script href="a.js"/></svg><p>Article body</p><script>x</script>`,
    `<svg><script>if (a<b) x</script></svg><p>after</p>`,
    `<svg><style><script>s</script></style><title><p>t</p></title></svg><script>s</script>`,
    `<math><mi><![CDATA[ a>b <script>x</script> ]]></mi></math><p>after</p>`,
    `<p><![CDATA[ x ]]><script>s</script>`,
    `<a =="><script>">visible text</script>`,
    `<a href=/x/><script>s</script>`,
    `<script/>a = 1;</script><p>after</p>`,
    `<script><!--<${"a".repeat(64)}>--></script>after`,
    `<svg><foreignObject><div></svg></div></foreignObject><script><p>VIS</p></script></svg>`,
    `<svg></math><script><!--<script></script>--><p>VIS</p></script>`,
    `<math></svg><script><p>VIS</p></script></math>`,
    `<svg><foreignObject></svg><script>s</script>`,
    `<svg><foreignObject><script>s</script></foreignObject></svg>`,
    `<svg><desc><span></desc></span></desc><script><p>VIS</p></script></svg>`,
    `<math><mi><svg></math></svg></mi><script><p>VIS</p></script></math>`,
    `<math><annotation-xml encoding="text/html"><div></div></annotation-xml><script><p>VIS</p></script></math>`,
    `<math><annotation-xml encoding=x encoding="text/html"><div></div><script><p>VIS</p></script></math>`,
    `<math><annotation-xml><svg><script>s</script></svg><script><p>VIS</p></script></math>`,
    `<svg><font color=red><script>s</script></svg>`,
    `<svg><font><script><p>VIS</p></script></font></svg>`,
    `<svg><g></p><script>s</script>`,
    `<svg><foreignObject><b><svg></b><script><p>VIS</p></script>`,
    `<table><td><svg><foreignObject></td><script>s</script></svg>`,
    `<div><svg></div><textarea><p><script>VIS</script></textarea>`,
    `<details><svg></details><title><script><p>VIS</p></script>`,
    `<h1><math></h1><plaintext><br><script><p>VIS</p></script>`,
    `<em><svg></em><math></svg><script><p>VIS</p></script>`,
    `<select><svg><textarea><i><script><p>VIS</p></script>`,
    `<frameset><svg><noframes><p><script><p>VIS</p></script>`,
    `<svg><foreignObject><p><hr></foreignObject><script><p>VIS</p></script></svg>`,
    `<svg><foreignObject><p><xmp></xmp></foreignObject><script><p>VIS</p></script></svg>`,
    `<svg><foreignObject><custom-element-aaaaa></custom-element-aaaab></svg></custom-element-aaaaa></foreignObject><script><p>VIS</p></script>`,
    `<select><style><textarea></style><script><p>VIS</p></script>`,
    `<select><noembed><textarea></noembed><script><p>VIS</p></script>`,
    `<frameset><textarea><noframes></textarea><script><p>VIS</p></script>`,
    `<select><option><script>s</script></select><p>after</p><script>s</script>`,
    `<script src=a.js /><select></script><plaintext><script>visible text`,
    `<svg><title><title></title><plaintext></svg><script><p>VIS</p></script>`,
  ])("matches the HTML parser: %s", html => {
    expectSameDocument(html);
    expectSameDocument(html, [1]);
    expectSameDocument(html, [3, 1, 2]);
  });

  test("matches the HTML parser on generated documents in any chunking", () => {
    const parts = ["<script>", "<script type=module>", "</script>", "</SCRIPT >", "<!--", "-->", "--!>", "<script/>",
      "<p>", "</p>", "<a href='", "'>", '"', "=", " ", "<title>", "</title>", "<textarea>", "</textarea>", "<style>",
      "</style>", "<", "/", ">", "!", "-", "x", "<div class=\"", "<!DOCTYPE html>", "</", "<noscript>", "&lt;", "script",
      "<svg>", "</svg>", "<math>", "</math>", "/>", "<![CDATA[", "]]>", "<a ==", "<foreignObject>"];
    let seed = 7;
    const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    for (let run = 0; run < 3000; run++) {
      let html = "";
      for (let n = random(24) + 1; n > 0; n--) html += parts[random(parts.length)];
      expectSameDocument(html);
      expectSameDocument(html, [random(5) + 1, random(3) + 1]);
    }
  });

  test("matches the HTML parser on generated foreign content in any chunking", () => {
    const parts = ["<svg>", "</svg>", "<math>", "</math>", "<foreignObject>", "</foreignObject>", "<desc>", "</desc>",
      "<title>", "</title>", "<mi>", "</mi>", "<annotation-xml>", "<annotation-xml encoding='text/html'>",
      "</annotation-xml>", "<mglyph>", "<g>", "</g>", "<div>", "</div>", "<span>", "</span>", "<p>", "</p>", "<b>",
      "</b>", "<font color=x>", "<font>", "</font>", "<br>", "</br>", "<li>", "<table>", "<td>", "</td>", "<template>",
      "</template>", "<style>", "</style>", "<textarea>", "</textarea>", "<![CDATA[", "]]>", "<!--", "-->", "/>",
      "<script>", "<script/>", "<script src=a.js />", "</script>", "<p>VIS</p>", "x", " ", "<a>", "</a>", "<select>", "</select>", "<image>", "<img>",
      "<em>", "</em>", "<details>", "</details>", "<h1>", "</h1>", "<hr>", "<xmp>", "</xmp>", "<plaintext>", "<noframes>",
      "<frameset>", "<option>", "<input>", "<custom-element-aaaaa>", "</custom-element-aaaab>", "<noembed>", "</noembed>"];
    let seed = 11;
    const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    for (let run = 0; run < 4000; run++) {
      let html = "";
      for (let n = random(30) + 1; n > 0; n--) html += parts[random(parts.length)];
      expectSameDocument(html);
      expectSameDocument(html, [random(7) + 1, random(3) + 1]);
    }
  });

  test("applies only to HTML in ASCII-compatible encodings", () => {
    const html = Buffer.from("<script>x</script>");
    expect(htmlScriptBodyFilter("text/html; charset=UTF-8")!(html).toString()).toBe("<script></script>");
    expect(htmlScriptBodyFilter("application/xhtml+xml")).toBeUndefined();
    expect(htmlScriptBodyFilter("text/html; charset=\"utf-16le\"")).toBeUndefined();
    expect(htmlScriptBodyFilter("text/html; charset=ISO-2022-JP")).toBeUndefined();
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<script>x</script>", "utf16le")]);
    const filter = htmlScriptBodyFilter("text/html")!;
    expect(filter(utf16)).toEqual(utf16);
    expect(filter(html)).toEqual(html);
  });
});
