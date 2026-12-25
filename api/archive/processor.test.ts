import { describe, expect, test } from "bun:test";
import { createArchiveService, rewriteAssetUrlsInCSS } from "@/api/archive/processor";
import { capturePage } from "@/api/archive/browser-capture";
import { assetProxyUrl } from "@/api/archive/asset-signature";

/** A proxied address as it appears inside serialized HTML. */
const proxied = (url: string) => assetProxyUrl("http://localhost:3000", url).replace("&", "&amp;");

const fixture: Omit<Awaited<ReturnType<typeof capturePage>>, "parsed"> = {
  fullHTMLContent: '<!doctype html><html lang="en"><body style="background:url(/header.png)"><script>danger()</script><p style="cursor:u\\72l(/cursor.png), auto">Article</p><a href="java&#9;script:alert(1)">bad</a><a href="next">Next</a><img src="/a.png" srcset="/a.png 1x, /b.png 2x"></body></html>',
  pageData: {
    baseUrl: "https://example.com/articles/post/",
    strippedScripts: true,
    metadata: { title: "Article", url: "https://example.com/articles/post/" },
  },
  cssSources: [{ content: 'p { background: url(../images/bg.png) }', baseUrl: "https://styles.example/theme/main.css", media: "screen and (min-width: 600px)" }],
};

describe("archive processing", () => {
  test('parses untrusted outer media conditions within the URL validation pass', async () => {
    const service = createArchiveService(async () => ({ ...fixture,
      cssSources: [{ content: 'p{color:red}', baseUrl: 'https://styles.example/main.css',
        media: 'screen {} body{background:url(javascript:evil)} @media screen' }],
    }));
    const result = await service('https://example.com/media');
    expect(result.css).not.toContain('javascript:');
    expect(result.css).toContain('color: red');
  });
  test('returns the observed final URL separately from requested URL and document base', async () => {
    const resolvedUrl = 'https://example.com/article/';
    const service = createArchiveService(async () => ({ ...fixture,
      pageData: { ...fixture.pageData, baseUrl: 'https://assets.example/',
        metadata: { ...fixture.pageData.metadata, url: resolvedUrl } },
    }));
    const result = await service('https://example.com/article');
    expect(result.url).toBe('https://example.com/article');
    expect(result.resolvedUrl).toBe(resolvedUrl);
    expect((await service('https://example.com/article#quote')).resolvedUrl).toBe(resolvedUrl);
  });
  test('preserves validated embedded font faces without allowing arbitrary data URLs', () => {
    const data = `data:application/x-font-woff;charset=utf-8;base64,${Buffer.from('wOFFfont').toString('base64')}`;
    const css = rewriteAssetUrlsInCSS(`@font-face {font-family: Equity;src:url("${data}")} p {background:url(data:text/html;base64,PGh0bWw+);}`, 'https://example.com', 'http://localhost:3000');
    expect(css).toContain('data:font/woff;base64,');
    expect(css).toContain('about:blank');
    expect(css).not.toContain('data:text/html');
  });
  test('allows passive SVG only through CSS URLs while keeping active SVG blocked', async () => {
    const safe = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><path stroke="rgba(255,255,255,0.55)" d="M4 7h22M4 15h22M4 23h22"/></svg>')}`;
    const unsafe = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="evil()"/>').toString('base64')}`;
    const css = rewriteAssetUrlsInCSS(`.icon{background:url("${safe}")} .bad{background:url("${unsafe}")}`, 'https://example.com', 'http://localhost:3000');
    expect(css).toContain('data:image/svg+xml;base64,');
    expect(css).toContain('about:blank');
    expect(css).not.toContain(unsafe);
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: `<img src="${safe}"><p style="background:url('${safe}')">Icon</p>`,
    }));
    const result = await service('https://example.com/icon');
    expect(result.html).not.toMatch(/src="data:image\/svg/);
    expect(result.html).toContain('data:image/svg+xml;base64,');
  });
  test('retains limited-quirks document mode through server serialization', async () => {
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><p>Legacy article</p>',
    }));
    expect((await service('https://example.com/legacy')).html).toStartWith('<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"');
  });
  test('keeps commas inside image CDN URLs while rewriting responsive candidates', async () => {
    const image = 'https://substackcdn.com/image/fetch/w_1456,c_limit,f_auto,q_auto/example.jpg';
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: `<img srcset="${image} 1456w, /small.jpg 320w">`,
    }));
    const result = await service('https://example.com/article');
    expect(result.html).toContain(`${proxied(image)} 1456w, ${proxied('https://example.com/small.jpg')} 320w`);
  });
  test('promotes missing lazy image sources through the same validated proxy', async () => {
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: '<img data-src="/hero.jpg"><img src="/keep.jpg" data-src="/other.jpg"><img data-src="javascript:evil()"><picture><source data-srcset="/wide.jpg 900w"><img data-src="/small.jpg"></picture>',
    }));
    const result = await service('https://example.com/article');
    expect(result.html).toContain(`src="${proxied('https://example.com/hero.jpg')}"`);
    expect(result.html).toContain(`src="${proxied('https://example.com/keep.jpg')}"`);
    expect(result.html).toContain(`srcset="${proxied('https://example.com/wide.jpg')} 900w"`);
    expect(result.html).not.toMatch(/\ssrc="javascript:/);
  });
  test("shows the real picture when a lazy image ships a placeholder", async () => {
    const gif = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: `<img src="${gif}" data-src="/a.jpg"><img src="/img/blank.gif" data-lazy-src="/b.jpg"><img src="${gif}"><img src="/unblanketed.jpg" data-src="/no.jpg"><picture><source srcset="${gif}" data-srcset="/c.jpg 2x"></picture>`,
    }));
    const { html } = await service("https://example.com/article");
    for (const path of ["a.jpg", "b.jpg", "c.jpg", "unblanketed.jpg"]) expect(html).toContain(proxied(`https://example.com/${path}`));
    expect(html.split(gif)).toHaveLength(2);
    expect(html).not.toContain(proxied("https://example.com/no.jpg"));
  });
  test("a stylesheet nested deeply enough to overflow the parser is dropped, not the article", async () => {
    const deep = "a{".repeat(50_000);
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: `<style>${deep}</style><p style="color:red;x:${"(".repeat(50_000)}">Article</p>`,
      cssSources: [{ content: deep, baseUrl: "https://example.com/", media: "" }, { content: "p{color:blue}", baseUrl: "https://example.com/", media: "" }],
    }));
    const { html, css } = await service("https://example.com/article");
    expect(html).toContain("Article");
    expect(css).toContain("#00f");
  });
  test("a crafted image address cannot stall placeholder detection", async () => {
    const service = createArchiveService(async () => ({ ...fixture, fullHTMLContent: `<img src="${"-lazy.".repeat(80_000)}"><p>Article</p>` }));
    const started = performance.now();
    expect((await service("https://example.com/article")).html).toContain("Article");
    expect(performance.now() - started).toBeLessThan(2_000);
  });
  test("retains article text nested in legacy forms without submission controls", async () => {
    const service = createArchiveService(async () => ({
      ...fixture,
      fullHTMLContent: '<!doctype html><body marginwidth="0" topmargin="0"><form action="/submit"><h2>Seven principles</h2><p>Closing argument</p><input name="secret"><button formaction="/other">Submit</button><script>evil()</script></form></body>',
    }));
    const result = await service('https://example.com/article');
    expect(result.html).toContain('<h2>Seven principles</h2>');
    expect(result.textContent).toContain('Closing argument');
    expect(result.html).not.toMatch(/<(form|input|button|script)\b/);
    expect(result.bodyAttrs.marginwidth).toBe('0');
    expect(result.bodyAttrs.topmargin).toBe('0');
  });
  test("preserves original root and typography selectors without archive scoping", async () => {
    const css = `
      :root { --reading-font: Georgia; }
      html { font-family: var(--reading-font); }
      body { font-family: serif; }
      html.dark body#article > main .copy { font-family: Georgia !important; }
      :where(.caption) { font-family: monospace; }
    `;
    const processed = rewriteAssetUrlsInCSS(css, 'https://example.com', 'https://api.henry.ink');
    expect(processed).not.toBeNull();
    expect(processed).toContain(":root {");
    expect(processed).toContain("html {");
    expect(processed).toContain("body {");
    expect(processed).toContain("html.dark body#article > main .copy {");
    expect(processed).toContain("!important");
    expect(processed).toContain(":where(.caption)");
    expect(processed).not.toContain("archive-mode");
    expect(processed).not.toContain("@layer");
  });

  test("retains source layer order, unlayered root rules, and stylesheet media", async () => {
    const service = createArchiveService(async () => ({
      ...fixture,
      fullHTMLContent: fixture.fullHTMLContent.replace('<html', '<html class="dark"'),
      cssSources: [
        {
          content: '@layer reset, theme; @layer reset { body { font-family: serif; } }',
          baseUrl: "https://styles.example/reset.css",
          media: "",
        },
        {
          content: ':root { --reading-font: Georgia; } @layer theme { html.dark body { font-family: var(--reading-font); } }',
          baseUrl: "https://styles.example/theme.css",
          media: "screen and (min-width: 600px)",
        },
        {
          content: 'body { font-family: Georgia; }',
          baseUrl: "https://styles.example/overrides.css",
          media: "",
        },
      ],
    }));
    const { css } = await service("https://example.com/articles/post/");
    const layerOrder = [...new Set([...css.matchAll(/@layer\s+([^;{]+)[;{]/g)]
      .flatMap(match => match[1].split(',').map(name => name.trim())))];
    expect(layerOrder).toEqual(["reset", "theme"]);
    expect(css).toContain("@layer reset {");
    expect(css).toContain("@layer theme {");
    expect(css).toMatch(/@media screen and \((?:min-width:\s*600px|width\s*>=\s*600px)\)\s*\{\s*:root\s*\{/);
    expect(css).toContain("html.dark body {");
    expect(css).toContain(":root {");
    expect(css).not.toContain("archive-mode");
    expect(css).not.toContain("@layer utilities");
    const rules = ["@layer reset {", "@media screen", ":root {", "@layer theme {", "font-family: Georgia;"];
    const positions = rules.map(rule => css.indexOf(rule));
    expect(positions.every(position => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  test("preserves safe root attributes but not event or data attributes", async () => {
    const service = createArchiveService(async () => ({
      ...fixture,
      fullHTMLContent: `<!doctype html>
        <html id="source-root" class="dark" lang="en" dir="rtl" style="color:red"
          bgcolor="#111111" text="#eeeeee" link="#00aaff" vlink="#aa00ff" alink="#ff0000"
          onclick="danger()" data-source="ignored">
        <body id="source-body" class="reading" lang="fr" dir="ltr" style="color:blue"
          bgcolor="#222222" text="#dddddd" link="#00bbff" vlink="#bb00ff" alink="#ff1111"
          onload="danger()" data-source="ignored"><p>Article</p></body></html>`,
    }));
    const result = await service("https://example.com/articles/post/");
    expect(result.htmlAttrs).toMatchObject({
      id: "source-root", class: "dark", lang: "en", dir: "rtl",
      bgcolor: "#111111", text: "#eeeeee", link: "#00aaff", vlink: "#aa00ff", alink: "#ff0000",
    });
    expect(result.bodyAttrs).toMatchObject({
      id: "source-body", class: "reading", lang: "fr", dir: "ltr",
      bgcolor: "#222222", text: "#dddddd", link: "#00bbff", vlink: "#bb00ff", alink: "#ff1111",
    });
    expect(result.htmlAttrs.style).toContain("color: red");
    expect(result.bodyAttrs.style).toContain("color: #00f");
    const allowed = ['class', 'style', 'lang', 'id', 'dir', 'bgcolor', 'text', 'link', 'vlink', 'alink'].sort();
    expect(Object.keys(result.htmlAttrs).sort()).toEqual(allowed);
    expect(Object.keys(result.bodyAttrs).sort()).toEqual(allowed);
    expect(result.html).not.toContain("onclick");
    expect(result.html).not.toContain("onload");
  });

  test("preserves explicit HTML language without adding a BODY language override", async () => {
    const service = createArchiveService(async () => ({
      ...fixture,
      fullHTMLContent: '<!doctype html><html lang="en-US"><body><p>Article</p></body></html>',
    }));
    const result = await service("https://example.com/articles/post/");
    expect(result.htmlAttrs.lang).toBe("en-US");
    expect(result.bodyAttrs).not.toHaveProperty("lang");
    expect(result.html).toContain('<html lang="en-US">');
    expect(result.html).toContain('<body>');
  });

  test("keeps dangerous CSS URLs blocked and enforces byte rather than character bounds", async () => {
    const rewritten = rewriteAssetUrlsInCSS('body { background: url("javascript:alert(1)"); }', "https://example.com", "https://api.henry.ink");
    expect(rewritten).toContain("about:blank");
    expect(rewritten).not.toContain("javascript:");
    const oversized = `/*${"\u00e9".repeat(1024 * 1024)}*/`;
    expect(oversized.length).toBeLessThan(2 * 1024 * 1024);
    expect(rewriteAssetUrlsInCSS(oversized, "https://example.com", "https://api.henry.ink")).toBe("");
  });

  test("coalesces capture into one copy, with assets at the configured public origin", async () => {
    let captures = 0;
    const service = createArchiveService(async () => { captures++; await Bun.sleep(10); return fixture; }, { assetOrigin: "https://api.henry.ink" });
    const input = "https://example.com/articles/post/";
    const results = await Promise.all(Array.from({ length: 5 }, () => service(input)));
    expect(captures).toBe(1);
    expect(results[0].html).toContain("https://api.henry.ink/api/asset-proxy");
    expect(results[0].html).toContain('href="https://example.com/articles/post/next"');
    const fragment = await service(input + "#quote");
    expect(fragment.url).toBe(input + "#quote");
    expect(captures).toBe(1);
  });

  test('keeps relative current-article fragments in the source document', async () => {
    const service = createArchiveService(async () => ({ ...fixture,
      fullHTMLContent: '<p id="section">Article</p><a href="../post/#section">Same article</a><a href="next#section">Next article</a>',
    }));
    const result = await service('https://example.com/articles/post/');
    expect(result.html).toContain('href="https://example.com/articles/post/#section"');
    expect(result.html).toContain('href="https://example.com/articles/post/next#section"');
  });

  test("preserves stylesheet bases/media, rewrites inline URLs, and removes scripts", async () => {
    const service = createArchiveService(async () => fixture);
    const result = await service("https://example.com/articles/post/");
    expect(result.css).toContain("@media screen");
    expect(result.css).toContain("600px");
    expect(result.css).toContain(encodeURIComponent("https://styles.example/images/bg.png"));
    expect(result.html).toContain(encodeURIComponent("https://example.com/cursor.png"));
    expect(result.html).toContain(encodeURIComponent("https://example.com/b.png"));
    expect(result.bodyAttrs.style).toContain("asset-proxy");
    expect(result.html).not.toContain("<script");
    expect(result.html).not.toContain("java\tscript");
    expect(result.textContent).toContain("Article");
    expect(result.textContent).not.toContain("danger()");
  });

  test("escaped imports are removed after parsing and escaped URLs are rewritten", async () => {
    const css = '@\\69mport "https://evil.example/global.css"; .x {background:u\\72l(https://example.com/a.png)}';
    const rewritten = rewriteAssetUrlsInCSS(css, "https://example.com", "https://api.henry.ink");
    expect(rewritten).not.toContain("@import");
    expect(rewritten).not.toContain("global.css");
    expect(rewritten).toContain("asset-proxy");
  });

  test("relative links use the final redirected document base without requiring a rewrite host", async () => {
    const redirected = {
      ...fixture,
      fullHTMLContent: '<!doctype html><p id="section">Article</p><a href="next">Next</a><a href="/root">Root</a><a href="#section">Section</a><a href="https://external.example/path">External</a><map name="plan"><area href="floor" alt="Floor"><area href="javascript:steal()" alt="Bad"></map>',
      pageData: { ...fixture.pageData, baseUrl: "https://redirect.example/new/path/article/" },
    };
    const service = createArchiveService(async () => redirected);
    const result = await service("https://example.com/original");
    expect(result.html).toContain('href="https://redirect.example/new/path/article/next"');
    expect(result.html).toContain('href="https://redirect.example/root"');
    expect(result.html).toContain('href="#section"');
    expect(result.html).toContain('href="https://external.example/path"');
    expect(result.html).toContain('<area href="https://redirect.example/new/path/article/floor"');
    expect(result.html).not.toContain('javascript:');
  });

  test("only operator-controlled font hosts bypass the asset proxy", () => {
    const css = rewriteAssetUrlsInCSS([
      '@font-face{font-family:A;src:url(https://fonts.gstatic.com/s/inter/v1/inter.woff2)}',
      '@font-face{font-family:B;src:url(https://cdn.jsdelivr.net/npm/anyone/font.woff2)}',
      '.a{background:url(https://unpkg.com/anyone/pixel.png)}',
      '.b{background:url(https://evil-fonts.gstatic.com.example/x.png)}',
    ].join('\n'), "https://example.com", "https://api.henry.ink");
    expect(css).toContain('https://fonts.gstatic.com/s/inter/v1/inter.woff2');
    expect(css.match(/https:\/\/api\.henry\.ink\/api\/asset-proxy/g)).toHaveLength(3);
    expect(css).not.toMatch(/url\(["']?https:\/\/(cdn\.jsdelivr\.net|unpkg\.com|evil-fonts)/);
  });

  test("single-pass capturePage integration, JSON baseline round-trip, and captured reuse stay safe", async () => {
    const responses = new Map<string, { contentType: string; body: string }>([
      ["https://source.example/post", {
        contentType: "text/html; charset=utf-8",
        body: '<!doctype html><html><head><link rel="stylesheet" href="/theme/main.css"><link rel="stylesheet" media="screen and (min-width: 600px)" href="/theme/wide.css"></head><body style="background:url(/bg.png)"><img class="main" src="/hero.png"><p class="child wide">Body</p></body></html>',
      }],
      ["https://source.example/theme/main.css", {
        contentType: "text/css",
        body: '@import "child.css"; .main{background:url(/main.png)}',
      }],
      ["https://source.example/theme/child.css", {
        contentType: "text/css",
        body: '.child{background:url(../img/child.png)}',
      }],
      ["https://source.example/theme/wide.css", {
        contentType: "text/css",
        body: '.wide{background:url(/wide.png)}',
      }],
    ]);
    const fetcher = async (target: string) => {
      const hit = responses.get(target);
      if (!hit) throw new Error(`unexpected fetch: ${target}`);
      return { url: target, status: 200, headers: new Headers({ "content-type": hit.contentType }), body: Buffer.from(hit.body) };
    };

    const singlePass = createArchiveService((target, options) => capturePage(target, fetcher, options), { assetOrigin: "https://api.henry.ink" });
    const processed = await singlePass("https://source.example/post");
    expect(processed.css).toContain(assetProxyUrl("https://api.henry.ink", "https://source.example/img/child.png"));
    expect(processed.css).toContain(assetProxyUrl("https://api.henry.ink", "https://source.example/main.png"));
    expect(processed.css).toContain(assetProxyUrl("https://api.henry.ink", "https://source.example/wide.png"));
    expect(processed.css).toContain("@media screen");

    // Reusing a captured object or round-tripping through JSON (baseline/compare) must not crash or double-mutate.
    const captured = await capturePage("https://source.example/post", fetcher);
    const jsonClone = JSON.parse(JSON.stringify(captured));
    expect("parsed" in jsonClone).toBe(false);
    const first = await createArchiveService(async () => captured, { assetOrigin: "https://api.henry.ink" })("https://source.example/post");
    const second = await createArchiveService(async () => captured, { assetOrigin: "https://api.henry.ink" })("https://source.example/post");
    const replayed = await createArchiveService(async () => jsonClone, { assetOrigin: "https://api.henry.ink" })("https://source.example/post");
    expect(second.html).toBe(first.html);
    expect(second.bodyAttrs.style).toBe(first.bodyAttrs.style);
    expect(replayed.html).toBe(first.html);
    expect(replayed.css).toBe(processed.css);
  });
});

describe("one cleaning pass", () => {
  const hostile = `<!doctype html><html lang="en" onclick="steal()" data-theme="dark"><head><title>T</title>
    <meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/"><link rel="prefetch" href="https://evil.example/ping">
    <style>p{color:red}</style><script>head()</script></head>
    <body class="post" onload="steal()" marginwidth="0">
    <article><h1 onmouseover="steal()">Title</h1><p id="first">First <a href="javascript:steal()">bad link</a> <a href="/next">good link</a> paragraph.</p>
    <script>body()</script><noscript><img src=x onerror=steal()></noscript><template><p>Template text</p></template>
    <iframe src="https://evil.example"></iframe><object data="x.swf"></object><embed src="x.swf">
    <form action="https://evil.example"><p>Text inside a form.</p><input name="q"><button formaction="https://evil.example">Go</button></form>
    <svg viewBox="0 0 10 10"><circle r="4"></circle><foreignObject><div onclick="steal()">foreign</div></foreignObject><use xlink:href="#x"></use><animate attributeName="r"></animate><script>svg()</script></svg>
    <math><annotation-xml encoding="text/html"><img src=x onerror=steal()></annotation-xml></math>
    <side-note class="aside" is="evil-element">Passive custom container.</side-note>
    <img src="/photo.jpg" onerror="steal()" srcdoc="<script>x</script>"><div contenteditable autofocus style="background:url(javascript:steal())">Editable</div>
    <video src="data:video/mp4;base64,AAAA" controls></video><audio src="data:text/html;base64,PGI+"></audio>
    <svg><image href="data:image/svg+xml;base64,PHN2Zy8+"></image></svg><img alt="dot" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
    <p>Last paragraph.</p></article></body></html>`;
  const clean = () => createArchiveService(async () => ({ ...fixture, fullHTMLContent: hostile }))("https://example.com/hostile");

  test("a cleaned page holds the article and nothing that could act", async () => {
    const result = await clean();
    for (const text of ["Title", "good link", "Text inside a form.", "Passive custom container.", "Last paragraph."]) {
      expect(result.html).toContain(text);
    }
    expect(result.html).toContain("<circle");
    // "is" cannot be removed from an element, so the allowlist blanks it.
    expect(result.html).toContain('<side-note class="aside" is="">');
    expect(result.html).toContain('href="https://example.com/next"');
    expect(result.html).toContain(proxied("https://example.com/photo.jpg"));
    expect(result.html).not.toMatch(/<(script|style|iframe|object|embed|form|input|button|noscript|template|math|meta|base|link|title|foreignobject|use|animate)\b/i);
    expect(result.html).not.toMatch(/\son[a-z]+\s*=|javascript:|srcdoc|contenteditable|autofocus|formaction|xlink:href|evil-element|data-theme|evil\.example|steal\(/i);
    expect(result.textContent).not.toMatch(/head\(\)|body\(\)|svg\(\)|Template text|foreign/);
    expect(result.html).not.toMatch(/data:(?!image\/gif)/);
    expect(result.html).toContain('src="data:image/gif;base64,R0lGODlhAQABAAAAACw="');
    expect(result.htmlAttrs).toMatchObject({ lang: "en" });
    expect(result.bodyAttrs).toMatchObject({ class: "post", marginwidth: "0" });
  });

  test("the reader's own pass finds nothing left to remove from a cleaned page", async () => {
    const { JSDOM } = await import("jsdom");
    const { default: createDOMPurify } = await import("dompurify");
    const { readerHtmlPolicy } = await import("@/src/lib/reader-html-policy");
    for (const html of [(await clean()).html, (await createArchiveService(async () => fixture)("https://example.com/articles/post/")).html]) {
      const reader = new JSDOM(html);
      try {
        const kept = reader.window.document.body.innerHTML;
        expect(createDOMPurify(reader.window).sanitize(html, readerHtmlPolicy)).toBe(kept);
      } finally { reader.window.close(); }
    }
  });

  test("markup that shadows document properties cannot make the pass clean the wrong element", async () => {
    const shadows = ["body", "head", "documentElement", "querySelectorAll", "querySelector", "createElement", "implementation"];
    const page = `<!doctype html><html><body><p>Before.</p>${shadows.map(name => `<img name="${name}" src="/${name}.png">`).join("")}
      <form name="head"><p>In a form.</p></form><object id="body" name="documentElement"></object><iframe name="body"></iframe>
      <script>steal()</script><p onclick="steal()">After.</p></body></html>`;
    const result = await createArchiveService(async () => ({ ...fixture, fullHTMLContent: page }))("https://example.com/shadowed");
    expect(result.html).toStartWith("<!doctype html><html><head></head><body>");
    for (const text of ["Before.", "In a form.", "After."]) expect(result.textContent).toContain(text);
    expect(result.html).not.toMatch(/<script|onclick|steal\(|<iframe|<object|<form/);
    for (const name of shadows) expect(result.html).toContain(proxied(`https://example.com/${name}.png`));
  });

  test("Text only keeps in-page anchors whose names are also DOM properties", async () => {
    const { JSDOM } = await import("jsdom");
    const { extractReadableArticle } = await import("@/henry-ink/reader/readable");
    const url = "https://example.com/reference";
    const page = `<!doctype html><article><h1>Reference</h1><p><a href="#attributes">Attributes</a> <a href="#title">Title</a> <a href="#links">Links</a></p>
      <h2 id="attributes">Attributes</h2><p>About attributes.</p><h2 id="title">Title</h2><p>About titles.</p><h2 id="links">Links</h2><p>About links.</p></article>`;
    const archive = await createArchiveService(async () => ({ ...fixture, fullHTMLContent: page,
      pageData: { ...fixture.pageData, baseUrl: url, metadata: { ...fixture.pageData.metadata, url } } }))(url);
    const host = new JSDOM("");
    try {
      const text = await extractReadableArticle(archive, url, host.window.document);
      for (const name of ["attributes", "title", "links"]) {
        expect(text.html).toContain(`href="#henry-text-${name}"`);
        expect(text.html).toContain(`id="henry-text-${name}"`);
      }
    } finally { host.window.close(); }
  });
});
