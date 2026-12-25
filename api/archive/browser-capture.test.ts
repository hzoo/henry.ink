import { expect, test, jest } from "bun:test";
import { capturePage, createCaptureDownloader, MAX_CSS_BYTES, MAX_PAGE_BYTES } from "@/api/archive/browser-capture";
import { flattenCapturedStylesheets } from "@/api/archive/captured-css";
import { ARCHIVE_USER_AGENT, ArchiveFetchError, createPublicFetcher, type PublicFetcher, type PublicFetchOptions, type PublicResource } from "@/api/archive/public-fetch";
import { chromium } from "playwright";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { createAssetProxyHandler } from "@/api/archive/routes";
import { assetProxyUrl } from "@/api/archive/asset-signature";
import { createArchiveService, rewriteAssetUrlsInCSS } from "@/api/archive/processor";

const browserTest = test.skipIf(!process.env.ARCHIVE_BROWSER_TESTS);

const resource = (url: string, bytes = 10): PublicResource => ({
  url, status: 200, headers: new Headers({ "content-type": "text/css" }), body: Buffer.alloc(bytes),
});

test("capture admits at most four network downloads from a 39-stylesheet burst", async () => {
  const controller = new AbortController();
  const gates: Array<() => void> = [];
  let active = 0;
  let peak = 0;
  let calls = 0;
  const download = createCaptureDownloader(async url => {
    calls++;
    peak = Math.max(peak, ++active);
    await new Promise<void>(resolve => gates.push(resolve));
    active--;
    return resource(url);
  }, controller);
  try {
    const results = Array.from({ length: 39 }, (_, i) => download(`https://source.example/${i}.css`, "stylesheet"));
    for (let i = 0; i < results.length; i += 4) {
      await Promise.resolve();
      expect(active).toBe(Math.min(4, results.length - i));
      for (const release of gates.splice(0)) release();
      await Promise.all(results.slice(i, i + 4));
    }
    expect(calls).toBe(39);
    expect(peak).toBe(4);
  } finally { controller.abort(); }
});

test("capture budget overflow aborts active downloads and rejects queued ones without starting them", async () => {
  const controller = new AbortController();
  const started: Array<{ options: PublicFetchOptions; resolve: (value: PublicResource) => void }> = [];
  const download = createCaptureDownloader((url, options) => new Promise(resolve => started.push({ options, resolve })), controller);
  const results = Promise.allSettled(Array.from({ length: 39 }, (_, i) => download(`https://source.example/${i}.css`, "stylesheet")));
  await Promise.resolve();
  expect(started).toHaveLength(4);
  started[0].options.onBytes!(1024 * 1024);
  started[1].options.onBytes!(1024 * 1024);
  expect(() => started[2].options.onBytes!(1)).toThrow("Page stylesheets too large");
  for (const [i, pending] of started.entries()) {
    expect(pending.options.signal?.aborted).toBe(true);
    pending.resolve(resource(`https://source.example/${i}.css`));
  }
  for (const result of await results) {
    expect(result.status).toBe("rejected");
    if (result.status === "rejected") expect(result.reason).toMatchObject({ status: 413, message: "Page stylesheets too large" });
  }
  expect(started).toHaveLength(4);
});

test("capture charges returned buffers from mock fetchers and keeps per-resource limits", async () => {
  for (const kind of ["document", "stylesheet"] as const) {
    const controller = new AbortController();
    const download = createCaptureDownloader(async url => resource(url, (kind === "document" ? MAX_PAGE_BYTES : MAX_CSS_BYTES) + 1), controller);
    await expect(download("https://source.example/resource", kind)).rejects.toMatchObject({ status: 413, message: "Resource too large" });
    expect(controller.signal.aborted).toBe(true);
  }
  const controller = new AbortController();
  const download = createCaptureDownloader(async url => resource(url, 1024 * 1024 + 1), controller);
  await download("https://source.example/one.css", "stylesheet");
  await expect(download("https://source.example/two.css", "stylesheet")).rejects.toMatchObject({ status: 413, message: "Page stylesheets too large" });
});

test("capture charges initial HTML toward the shared total and does not double-charge chunks", async () => {
  const controller = new AbortController();
  const download = createCaptureDownloader(async (url, options) => {
    const bytes = url.endsWith("overflow.css") ? 1 : (MAX_PAGE_BYTES + MAX_CSS_BYTES) / 2;
    options.onBytes!(bytes / 2);
    // Only half was reported: the returned buffer must charge the remainder.
    return resource(url, bytes);
  }, controller);
  await download("https://source.example/one", "document");
  await download("https://source.example/two", "document");
  await expect(download("https://source.example/overflow.css", "stylesheet")).rejects.toMatchObject({ status: 413, message: "Page resources too large" });
});

test("streamed bytes from failed resources still spend the capture budget", async () => {
  const controller = new AbortController();
  const download = createCaptureDownloader(async (_url, options) => {
    options.onBytes!(1024 * 1024);
    throw new Error("Connection lost after reading");
  }, controller);
  await expect(download("https://source.example/one.css", "stylesheet")).rejects.toThrow("Connection lost");
  await expect(download("https://source.example/two.css", "stylesheet")).rejects.toThrow("Connection lost");
  await expect(download("https://source.example/three.css", "stylesheet")).rejects.toMatchObject({ status: 413 });
});

test("capture cancellation rejects queued work without waiting for active fetchers", async () => {
  const controller = new AbortController();
  let calls = 0;
  const gates: Array<(value: PublicResource) => void> = [];
  const download = createCaptureDownloader(() => {
    calls++;
    return new Promise(resolve => gates.push(resolve));
  }, controller);
  const active = Promise.allSettled(Array.from({ length: 4 }, () => download("https://source.example/active.css", "stylesheet")));
  const queued = download("https://source.example/queued.css", "stylesheet");
  const failure = queued.catch(error => error);
  await Promise.resolve();
  controller.abort(new Error("Cancelled capture"));
  expect(await failure).toMatchObject({ message: "Cancelled capture" });
  expect(calls).toBe(4);
  for (const resolve of gates) resolve(resource("https://source.example/active.css"));
  await active;
  await expect(download("https://source.example/never.css", "stylesheet")).rejects.toThrow("Cancelled capture");
  expect(calls).toBe(4);
});

test("capture downloads only HTML/CSS, never executes source scripts, and reuses redirected CSS", async () => {
  const calls: string[] = [];
  const fetcher: PublicFetcher = async url => {
    calls.push(url);
    if (url === "https://source.example/start") return {
      url: "https://source.example/articles/post/", status: 200,
      headers: new Headers({ "content-type": "text/html" }),
      body: Buffer.from('<!doctype html><html><head><title>Static title</title><link rel="stylesheet" href="https://styles.example/old.css"></head><body><p>Static article</p><script>document.title="SOURCE SCRIPT EXECUTED";fetch("https://private.example/leak")</script><img src="slow.png"></body></html>'),
    };
    if (url === "https://styles.example/old.css") return {
      url: "https://styles.example/theme/main.css", status: 200,
      headers: new Headers({ "content-type": "text/css" }),
      body: Buffer.from('p {color:blue;background:url(../bg.png)}'),
    };
    throw new Error("Unexpected network request: " + url);
  };
  const result = await capturePage("https://source.example/start", fetcher);
  expect(result.pageData.metadata.title).toBe("Static title");
  expect(result.pageData.baseUrl).toBe("https://source.example/articles/post/");
  expect(result.cssSources[0].baseUrl).toBe("https://styles.example/theme/main.css");
  expect(result.cssSources[0].content).toContain("color:blue");
  expect(calls).toEqual(["https://source.example/start", "https://styles.example/old.css"]);
});

test("capture forwards document validation failures", async () => {
  const fetcher: PublicFetcher = async url => ({ url, status: 200, headers: new Headers({ "content-type": "application/pdf" }), body: Buffer.from("%PDF") });
  await expect(capturePage("https://source.example/file", fetcher)).rejects.toMatchObject({ status: 415 });
});

test("capture reports missing pages as not found, whatever their content type", async () => {
  for (const [status, type, expected] of [[404, "text/plain", 404], [410, "text/html", 404], [500, "text/plain", 502]] as const) {
    const fetcher: PublicFetcher = async url => ({ url, status, headers: new Headers({ "content-type": type }), body: Buffer.from("gone") });
    await expect(capturePage("https://source.example/gone", fetcher)).rejects.toMatchObject({ status: expected });
  }
});

function stylesheetFixture(sizes: number[]) {
  const cssPrefix = 'p{color:blue}/*';
  const sheets = sizes.map(bytes => Buffer.from(cssPrefix + 'x'.repeat(bytes - cssPrefix.length - 2) + '*/'));
  const cssLimits: number[] = [];
  const fetcher: PublicFetcher = async (url, options) => {
    const stylesheet = new URL(url).pathname.match(/^\/(\d+)\.css$/);
    let body: Buffer;
    if (stylesheet) {
      cssLimits.push(options.maxBytes);
      body = sheets[Number(stylesheet[1])];
    } else {
      body = Buffer.from('<!doctype html><head>' + sizes.map((_, index) => `<link rel="stylesheet" href="/${index}.css">`).join('') + '</head><body><p>Article</p></body>');
    }
    if (body.length > options.maxBytes) throw new ArchiveFetchError("Resource too large", 413);
    return { url, status: 200, headers: new Headers({ "content-type": stylesheet ? "text/css" : "text/html" }), body };
  };
  return { fetcher, cssLimits };
}

test("capture accepts a 542655-byte stylesheet within the 2 MiB CSS budget", async () => {
  const { fetcher, cssLimits } = stylesheetFixture([542_655]);
  const result = await capturePage("https://source.example/large-stylesheet", fetcher);
  expect(cssLimits).toEqual([2 * 1024 * 1024]);
  expect(result.cssSources).toHaveLength(1);
  expect(result.cssSources[0].content).toMatch(/color:\s*blue/);
});

test("stylesheets past the 2 MiB budget are dropped without losing the article", async () => {
  const { fetcher, cssLimits } = stylesheetFixture([1024 * 1024, 1024 * 1024 + 1]);
  const result = await capturePage("https://source.example/oversized-css-total", fetcher);
  expect(result.fullHTMLContent).toContain("<p>Article</p>");
  expect(result.cssSources.map(source => source.content.includes("blue"))).toEqual([true, false]);
  expect(cssLimits).toEqual([2 * 1024 * 1024, 2 * 1024 * 1024]);
});

test("stylesheets that never answer do not hold up the article", async () => {
  jest.useFakeTimers();
  try {
    let stalled = 0;
    const { fetcher } = stylesheetFixture(Array.from({ length: 20 }, () => 100));
    const captured = capturePage("https://source.example/stalled-css", (url, options) => {
      if (!url.endsWith(".css")) return fetcher(url, options);
      stalled++;
      return new Promise((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(options.signal!.reason)));
    });
    for (let turn = 0; turn < 50 && !stalled; turn++) await Promise.resolve();
    expect(stalled).toBe(4);
    jest.advanceTimersByTime(4_000);
    expect((await captured).fullHTMLContent).toContain("<p>Article</p>");
    expect(stalled).toBe(4);
  } finally { jest.useRealTimers(); }
});

test("capture propagates the modern UA through nested CSS imports without fetching fonts or executing scripts", async () => {
  const calls: string[] = [];
  const resources: Record<string, string> = {
    "https://source.example/article": '<!doctype html><title>Static</title><link rel="stylesheet" href="/main.css"><script>document.title="Executed"</script><p>Article</p>',
    "https://source.example/main.css": '@import "/child.css" layer(theme) supports(display:grid) screen; p{color:red}',
    "https://source.example/child.css": '@import "/font.css"; p{background:url(/image.png)}',
    "https://source.example/font.css": '@font-face{font-family:Test;font-weight:100 900;src:url(./font.woff2) format("woff2")}',
  };
  const fetcher = createPublicFetcher(async () => [{ address: "93.184.216.34", family: 4 }], async (url, options) => {
    calls.push(url.href);
    expect((options.headers as Record<string, string>)["User-Agent"]).toBe(ARCHIVE_USER_AGENT);
    if (!(url.href in resources)) throw new Error("Unexpected fetch: " + url.href);
    return Object.assign(Readable.from([Buffer.from(resources[url.href])]), {
      statusCode: 200, headers: { "content-type": url.pathname.endsWith(".css") ? "text/css" : "text/html" },
    }) as unknown as IncomingMessage;
  });
  const result = await capturePage("https://source.example/article", fetcher);
  expect(result.pageData.metadata.title).toBe("Static");
  expect(result.cssSources[0].content).not.toContain('@import');
  expect(result.cssSources[0].content).toContain('https://source.example/font.woff2');
  expect(result.cssSources[0].content).toContain('font-weight: 100 900');
  expect(result.cssSources[0].content).toContain('@layer theme');
  expect(result.cssSources[0].content).toContain('@supports (display: grid)');
  expect(calls).toEqual(Object.keys(resources));
});

test("capture decodes windows-1252 quotes, keeps head noscript styles, skips body noscript styles, and enforces preferred title sets", async () => {
  const htmlBytes = Buffer.from(
    '<!doctype html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">' +
    '<noscript><link rel="stylesheet" href="/async.css"></noscript>' +
    '<link rel="stylesheet" title="Day" href="/day.css">' +
    '<link rel="stylesheet" title="Night" href="/night.css">' +
    '<link rel="alternate stylesheet" title="Day" href="/alt.css">' +
    '<link rel="stylesheet" disabled href="/disabled.css">' +
    '</head><body><noscript><style>body{display:none}</style></noscript><p class="async day">\x93Smart quotes\x94 \x97 intact</p></body>',
    "latin1",
  );
  const fetched: string[] = [];
  const fetcher: PublicFetcher = async url => {
    fetched.push(url);
    if (url.endsWith(".css")) {
      return { url, status: 200, headers: new Headers({ "content-type": "text/css" }), body: Buffer.from(`\uFEFF.${url.split("/").pop()?.replace(".css", "")}{color:black}`) };
    }
    return { url, status: 200, headers: new Headers({ "content-type": "text/html" }), body: htmlBytes };
  };
  const service = createArchiveService(target => capturePage(target, fetcher), { assetOrigin: "https://api.henry.ink" });
  const archive = await service("https://source.example/essay");
  expect(fetched).toEqual(["https://source.example/essay", "https://source.example/async.css", "https://source.example/day.css"]);
  expect(archive.textContent).toContain("“Smart quotes” — intact");
  expect(archive.css).toContain(".async");
  expect(archive.css).toContain(".day");
  expect(archive.css).not.toContain(".night");
  expect(archive.css).not.toContain("display:none");
  expect(archive.css).not.toContain("\uFEFF");
});

test("capture preserves modern light-dark() colors, rewrites image-set URLs, handles XHTML self-closing script tags, and rejects deep tag bombs", async () => {
  const rewritten = rewriteAssetUrlsInCSS(
    'p { color: light-dark(#111, #eee); background-image: image-set(url("/hero.png") 1x, url("javascript:evil()") 2x); }',
    "https://source.example/post/",
    "https://api.henry.ink",
  );
  expect(rewritten).toContain("light-dark(");
  expect(rewritten).not.toContain("--lightningcss-light");
  expect(rewritten).toContain(encodeURIComponent("https://source.example/hero.png"));
  expect(rewritten).toContain("about:blank");
  expect(rewritten).not.toContain("javascript:");

  const xhtml = '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><script>outside()</script><head><script src="/app.js"/><title>XHTML</title></head><body><pre><![CDATA[const ok = 1 < 2;]]></pre><img data-src="/lazy.png"/></body></html>';
  const service = createArchiveService(target => capturePage(target, async url => ({
    url, status: 200, headers: new Headers({ "content-type": "application/xhtml+xml" }), body: Buffer.from(xhtml),
  })));
  const archive = await service("https://source.example/xhtml");
  expect(archive.textContent).toContain("const ok = 1 < 2;");
  expect(archive.html).not.toContain("outside()");
  expect(archive.html).not.toContain("xmlns=");
  expect(archive.html).toContain(encodeURIComponent("https://source.example/lazy.png"));
  expect(archive.html).toStartWith("<!doctype html>");

  const entityBomb = '<!DOCTYPE html [ <!ENTITY a "boom"> ]><html xmlns="http://www.w3.org/1999/xhtml"><body>&a;</body></html>';
  await expect(capturePage("https://source.example/entity", async url => ({
    url, status: 200, headers: new Headers({ "content-type": "application/xhtml+xml" }), body: Buffer.from(entityBomb),
  }))).rejects.toMatchObject({ status: 415 });

  const frameset = '<!doctype html><html><head></head><frameset></frameset><noframes><img src="https://evil.example/ping" onerror="evil()"></noframes></html>';
  const framesetArchive = await createArchiveService(target => capturePage(target, async url => ({
    url, status: 200, headers: new Headers({ "content-type": "text/html" }), body: Buffer.from(frameset),
  })))("https://source.example/frameset");
  expect(framesetArchive.html).not.toContain("evil.example");
  expect(framesetArchive.html).not.toContain("noframes");

  const noscriptBomb = "<!doctype html><head><noscript><p>" + "<b>".repeat(600) + "</noscript></head><body>ok</body>";
  await expect(capturePage("https://source.example/noscript-bomb", async url => ({
    url, status: 200, headers: new Headers({ "content-type": "text/html" }), body: Buffer.from(noscriptBomb),
  }))).rejects.toMatchObject({ status: 413 });

  const svgAndMetaHtml = Buffer.from(
    '<!doctype html><head><meta name="description" content="Fixing charset=iso-8859-1 bugs"><meta charset="utf-8"><style>@import "/latin1.css";</style></head>' +
    '<body><p class="quote">Curly “UTF-8” dash — ok</p><svg viewBox="0 0 10 10"><style>.diagram{fill:#123456}</style><rect class="diagram" width="10" height="10"/></svg></body>',
    "utf8",
  );
  const latin1ChildCss = Buffer.from('.quote::before { content: "\xa9 2026"; }', "latin1");
  const edgeArchive = await createArchiveService(target => capturePage(target, async url => {
    if (url.endsWith("/latin1.css")) {
      return { url, status: 200, headers: new Headers({ "content-type": "text/css; charset=iso-8859-1" }), body: latin1ChildCss };
    }
    return { url, status: 200, headers: new Headers({ "content-type": "text/html" }), body: svgAndMetaHtml };
  }))("https://source.example/svg-meta");
  expect(edgeArchive.textContent).toContain("Curly “UTF-8” dash — ok");
  expect(edgeArchive.css).toContain(".diagram");
  expect(edgeArchive.css).toContain("© 2026");

  const bomb = "<!doctype html><body>" + "<b>".repeat(600) + "deep";
  await expect(capturePage("https://source.example/bomb", async url => ({
    url, status: 200, headers: new Headers({ "content-type": "text/html" }), body: Buffer.from(bomb),
  }))).rejects.toMatchObject({ status: 413 });
});

browserTest("flattened conditional imports preserve the browser's named layer ordering", async () => {
  const baseUrl = "https://source.example/main.css";
  const childUrl = "https://source.example/child.css";
  const css = '@import "child.css" layer(first) supports(unknown:unknown); @import "child.css" layer(second); @layer first{p{color:red}} @layer second{p{color:blue}}';
  const child = { url: childUrl, status: 200, headers: new Headers({ "content-type": "text/css" }), body: Buffer.from('p{color:blue}') };
  const [flattened] = await flattenCapturedStylesheets([{ content: css, baseUrl, media: "" }], new Map([[childUrl, child]]));
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
    const page = await context.newPage();
    await context.route("**/*", route => route.fulfill({ contentType: "text/css", body: child.body }));
    await page.setContent(`<style>${css.replaceAll('"child.css"', `"${childUrl}"`)}</style><p>Article</p>`, { waitUntil: "load" });
    const originalColor = await page.locator("p").evaluate(element => getComputedStyle(element).color);
    await page.setContent(`<style>${flattened.content}</style><p>Article</p>`, { waitUntil: "load" });
    expect(await page.locator("p").evaluate(element => getComputedStyle(element).color)).toBe(originalColor);
  } finally { await browser.close(); }
}, 20_000);

test("five concurrent archives use one capture and one HTML download", async () => {
  let downloads = 0;
  let captures = 0;
  const fetcher: PublicFetcher = async url => {
    downloads++;
    return { url, status: 200, headers: new Headers({ "content-type": "text/html" }), body: Buffer.from('<!doctype html><title>Article</title><p>Original text</p><img src="https://images.example/slow.png">') };
  };
  const service = createArchiveService(url => { captures++; return capturePage(url, fetcher); });
  const results = await Promise.all(Array.from({ length: 5 }, () => service("https://source.example/article")));
  expect(captures).toBe(1);
  expect(downloads).toBe(1);
  expect(results).toHaveLength(5);
  expect(results[0].textContent).toContain("Original text");
});

test("stylesheets past the resource count are skipped", async () => {
  const { fetcher, cssLimits } = stylesheetFixture(Array.from({ length: 60 }, () => 100));
  const result = await capturePage("https://source.example/many-stylesheets", fetcher);
  expect(result.fullHTMLContent).toContain("<p>Article</p>");
  // The HTML document counts toward the 40-resource limit.
  expect(cssLimits).toHaveLength(39);
});

browserTest("proxied SVG still renders as an image and cannot execute in a document", async () => {
  const asset = "https://assets.example/csp-test.svg";
  const proxy = createAssetProxyHandler(async url => ({
    url, status: 200, headers: new Headers({ "content-type": "image/svg+xml" }),
    body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="red"/><script>globalThis.__sourceScriptExecuted=true</script></svg>'),
  }));
  const result = await proxy(new Request(assetProxyUrl("https://api.henry.ink", asset)));
  expect(result.status).toBe(200);
  const body = Buffer.from(await result.arrayBuffer());
  const headers = Object.fromEntries(result.headers);
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.route("**/*", async route => {
      const url = route.request().url();
      if (url.endsWith("/probe")) {
        await route.fulfill({ contentType: "text/html", body: '<img id="image" src="/asset.svg"><iframe src="/inline.svg"></iframe>' });
      } else {
        const responseHeaders = { ...headers };
        // Check CSP independently of attachment disposition on a navigable SVG.
        if (url.endsWith("/inline.svg")) delete responseHeaders["content-disposition"];
        await route.fulfill({ headers: responseHeaders, body });
      }
    });
    await page.goto("https://fixture.example/probe", { waitUntil: "load" });
    expect(await page.locator("#image").evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(12);
    const frame = page.frames().find(frame => frame.url().endsWith("/inline.svg"));
    expect(frame).toBeDefined();
    expect(await frame!.evaluate(() => (globalThis as typeof globalThis & { __sourceScriptExecuted?: boolean }).__sourceScriptExecuted)).toBeUndefined();
  } finally { await browser.close(); }
}, 20_000);

test("capturePage reports whether executable scripts or interactive embeds were present", async () => {
  const staticPage = await capturePage("https://source.example/essay", async url => ({
    url,
    status: 200,
    headers: new Headers({ "content-type": "text/html" }),
    body: Buffer.from('<!doctype html><html><head><script type="application/ld+json">{"@type":"Article"}</script></head><body><p>Plain essay</p></body></html>'),
  }));
  expect(staticPage.pageData.strippedScripts).toBe(false);

  const scriptPage = await capturePage("https://source.example/watch", async url => ({
    url,
    status: 200,
    headers: new Headers({ "content-type": "text/html" }),
    body: Buffer.from('<!doctype html><html><body><p>Watch</p><script src="/watch.js"></script></body></html>'),
  }));
  expect(scriptPage.pageData.strippedScripts).toBe(true);

  const canvasPage = await capturePage("https://source.example/canvas", async url => ({
    url,
    status: 200,
    headers: new Headers({ "content-type": "text/html" }),
    body: Buffer.from("<!doctype html><html><body><canvas width='100' height='100'></canvas></body></html>"),
  }));
  expect(canvasPage.pageData.strippedScripts).toBe(true);
});

test("pages whose size is mostly inline script data still capture, with script tags kept", async () => {
  const payload = `self.__next_f.push([1,"${"x".repeat(1024 * 1024)}"])`;
  const html = `<!doctype html><title>Long</title><p>Article</p>${`<script>${payload}</script>`.repeat(6)}<p>End</p>`;
  const serve = (body: string) => createPublicFetcher(async () => [{ address: "93.184.216.34", family: 4 }], async () =>
    Object.assign(Readable.from([Buffer.from(body)]), { statusCode: 200, headers: { "content-type": "text/html" } }) as unknown as IncomingMessage);
  const result = await capturePage("https://source.example/article", serve(html));
  expect(result.fullHTMLContent.length).toBeLessThan(1024);
  expect(result.fullHTMLContent).toContain("<script></script><p>End</p>");
  expect(result.pageData.strippedScripts).toBe(true);
  await expect(capturePage("https://source.example/article", serve(`<p>${"x".repeat(MAX_PAGE_BYTES)}</p>`))).rejects.toMatchObject({ status: 413 });
  await expect(capturePage("https://source.example/article", serve(`<script>${"x".repeat(17 * 1024 * 1024)}</script>`))).rejects.toMatchObject({ status: 413 });
});

test("a refresh that loses a stylesheet for a moment keeps the styled copy for an hour", async () => {
  let now = 0;
  let css: () => Response = () => new Response("p{color:blue}", { headers: { "content-type": "text/css" } });
  let captures = 0;
  const fetcher: PublicFetcher = async url => {
    const response = url.endsWith(".css") ? css()
      : new Response(`<link rel="stylesheet" href="/s.css"><p>Capture ${++captures}</p>`, { headers: { "content-type": "text/html" } });
    return { url, status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
  };
  const service = () => createArchiveService((url, options) => capturePage(url, fetcher, options),
    { now: () => now, staleWhileRevalidateMs: 1e9, refreshCooldownMs: 0 });
  const url = "https://source.example/styled";
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  const cached = service();
  expect((await cached(url)).css).toContain("#00f");
  const failures = [() => new Response("", { status: 503 }), () => { throw new TypeError("reset"); }];
  for (const failure of failures) {
    css = failure;
    now += 16 * 60_000;
    await cached(url);
    await settle();
    expect((await cached(url)).css).toContain("#00f");
    await settle();
  }
  now += 60 * 60_000;
  await cached(url);
  await settle();
  expect((await cached(url)).css).toBe("");

  const first = service();
  const before = captures;
  expect((await first(url)).css).toBe("");
  await first(url);
  expect(captures).toBe(before + 1);
});

test("a small page cannot expand past the size limit", async () => {
  const html = `<!doctype html><base href="https://source.example/${"a".repeat(8000)}/"><body>${"<a href=b>x</a>".repeat(3000)}`;
  await expect(createArchiveService((url, options) => capturePage(url, async target => ({
    url: target, status: 200, headers: new Headers({ "content-type": "text/html" }), body: Buffer.from(html),
  }), options))("https://source.example/expands")).rejects.toMatchObject({ status: 413 });
});
