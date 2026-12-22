import { describe, expect, test } from "bun:test";
import { PassThrough, Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { ARCHIVE_USER_AGENT, ArchiveFetchError, createPublicFetcher, requestResource } from "@/api/archive/public-fetch";
import { isPublicAddress, resolvePublicAddress, validateArchiveUrl } from "@/api/archive/url-validation";
import { htmlScriptBodyFilter } from "@/api/archive/script-filter";

const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
function response(body: Buffer | string, headers: Record<string, string> = {}, status = 200): IncomingMessage {
  return Object.assign(Readable.from([Buffer.from(body)]), { headers, statusCode: status }) as unknown as IncomingMessage;
}
const options = { maxBytes: 1024, timeoutMs: 1000 };

describe("public destination policy", () => {
  test("blocks URL encodings, credentials, special hosts and ports", () => {
    for (const url of ["https://127.0.0.1", "https://2130706433", "https://[::1]", "https://metadata.google.internal", "https://internal", "https://example.com:8443", "https://user:pass@example.com", "https://example.local./"]) {
      expect(validateArchiveUrl(url)).not.toBeNull();
    }
    expect(validateArchiveUrl("http://example.com")).toBeNull();
    expect(validateArchiveUrl("https://example.com:443")).toBeNull();
    expect(validateArchiveUrl("ftp://example.com")).not.toBeNull();
  });

  test("blocks private and special IPv4 and IPv6 destinations", () => {
    for (const ip of ["0.0.0.0", "10.0.0.1", "100.100.100.200", "127.0.0.1", "169.254.169.254", "172.16.1.1", "192.168.0.1", "198.18.0.1", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1"]) expect(isPublicAddress(ip)).toBe(false);
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    expect(isPublicAddress("2001:4860:4860::8888")).toBe(true);
  });

  test("a failed address lookup is an outage or a missing site, not a refusal, and stays private", async () => {
    for (const [code, status] of [["ENOTFOUND", 404], ["EAI_AGAIN", 502]] as const) {
      const fetcher = createPublicFetcher(async () => { throw Object.assign(new Error(`getaddrinfo ${code} example.com`), { code }); });
      const error = await fetcher("https://example.com", options).catch(error => error);
      expect(error).toMatchObject({ status });
      expect(error.message).not.toContain("getaddrinfo");
    }
  });

  test("rejects mixed public and private DNS answers", async () => {
    await expect(resolvePublicAddress("example.com", async () => [
      { address: "8.8.8.8", family: 4 }, { address: "::1", family: 6 },
    ])).rejects.toThrow("public addresses");
  });
});

describe("bounded public transport", () => {
  test("uses the same modern, identified browser UA for documents, CSS and redirects", async () => {
    expect(ARCHIVE_USER_AGENT).toMatch(/Chrome\/\d+\.\d+\.\d+\.\d+/);
    expect(ARCHIVE_USER_AGENT).toContain("AppleWebKit/");
    expect(ARCHIVE_USER_AGENT).toContain("HenryInk/1.0 (+https://henry.ink)");
    const requests: string[] = [];
    const fetcher = createPublicFetcher(publicDns, async (url, config) => {
      const headers = config.headers as Record<string, string>;
      expect(headers["User-Agent"]).toBe(ARCHIVE_USER_AGENT);
      expect(headers.Accept).toBe(url.pathname === "/article" ? "text/html,application/xhtml+xml" : "text/css");
      expect(headers.Cookie).toBeUndefined();
      expect(headers.Authorization).toBeUndefined();
      requests.push(url.href);
      return url.pathname === "/font.css"
        ? response("", { location: "https://fonts.example/variable.css" }, 302)
        : response("ok");
    });
    await fetcher("https://source.example/article", { ...options, accept: "text/html,application/xhtml+xml" });
    await fetcher("https://source.example/font.css", { ...options, accept: "text/css" });
    expect(requests).toEqual([
      "https://source.example/article", "https://source.example/font.css", "https://fonts.example/variable.css",
    ]);
  });

  test("pins lookup while keeping the hostname and disables connection reuse", async () => {
    let lookups = 0;
    const fetcher = createPublicFetcher(async () => {
      lookups++;
      return lookups === 1 ? await publicDns() : [{ address: "127.0.0.1", family: 4 }];
    }, async (url, config) => {
      expect(url.hostname).toBe("example.com");
      expect(config.agent).toBe(false);
      await new Promise<void>((resolve, reject) => config.lookup!("example.com", { all: false }, (error, address, family) => {
        if (error) return reject(error);
        expect(address).toBe("93.184.216.34");
        expect(family).toBe(4);
        resolve();
      }));
      return response("ok");
    });
    expect((await fetcher("https://example.com", options)).body.toString()).toBe("ok");
    expect(lookups).toBe(1);
  });

  test("the runtime's socket goes to the address lookup returns, not one it resolves itself", async () => {
    const server = createServer((request, reply) => reply.end(request.headers.host));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const lookups: string[] = [];
    try {
      // .invalid never resolves (RFC 6761): a reply proves the pinned address was dialled.
      const reply = await requestResource(new URL(`http://pinned.invalid:${port}/`), {
        agent: false,
        lookup: (hostname, lookupOptions, callback) => {
          lookups.push(hostname);
          if (lookupOptions.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
          else callback(null, "127.0.0.1", 4);
        },
      });
      const chunks: Buffer[] = [];
      for await (const chunk of reply) chunks.push(chunk as Buffer);
      expect(Buffer.concat(chunks).toString()).toBe(`pinned.invalid:${port}`);
      expect(lookups).toEqual(["pinned.invalid"]);
    } finally {
      server.close();
    }
  });

  test("revalidates redirects before connecting", async () => {
    let connections = 0;
    const fetcher = createPublicFetcher(async hostname => hostname === "example.com" ? publicDns() : [{ address: "169.254.169.254", family: 4 }], async () => {
      connections++;
      return response("", { location: "https://redirect.example/latest" }, 302);
    });
    await expect(fetcher("https://example.com", options)).rejects.toMatchObject({ status: 403 });
    expect(connections).toBe(1);
  });

  test("bounds redirect chains", async () => {
    let connections = 0;
    const fetcher = createPublicFetcher(publicDns, async () => {
      connections++;
      return response("", { location: "/again" }, 302);
    });
    await expect(fetcher("https://example.com", options)).rejects.toThrow("redirects");
    expect(connections).toBe(6);
  });

  test("limits bytes without Content-Length and rejects misleading lengths", async () => {
    const cases: Array<Record<string, string>> = [{}, { "content-length": "1" }, { "content-length": "1000" }];
    for (const headers of cases) {
      const fetcher = createPublicFetcher(publicDns, async () => response("123456789", headers));
      await expect(fetcher("https://example.com", { ...options, maxBytes: 8 })).rejects.toMatchObject({ status: 413 });
    }
  });

  test("limits decompressed bytes", async () => {
    const fetcher = createPublicFetcher(publicDns, async () => response(gzipSync("x".repeat(300)), { "content-encoding": "gzip" }));
    await expect(fetcher("https://example.com", { ...options, maxBytes: 50 })).rejects.toMatchObject({ status: 413 });
  });

  test("a filter's output is bounded by maxBytes and its input by maxInputBytes", async () => {
    const half = (chunk: Buffer) => chunk.subarray(0, chunk.length >> 1);
    const filtered = { ...options, maxBytes: 60, maxInputBytes: 200, filter: () => half };
    let reported = 0;
    const fetcher = (body: string, headers = {}) => createPublicFetcher(publicDns, async () => response(gzipSync(body), { "content-encoding": "gzip", ...headers }));
    const result = await fetcher("x".repeat(100))("https://example.com", { ...filtered, onBytes(bytes) { reported += bytes; } });
    expect(result.body.length).toBe(50);
    expect(reported).toBe(50);
    await expect(fetcher("x".repeat(140))("https://example.com", filtered)).rejects.toMatchObject({ status: 413 });
    await expect(fetcher("x".repeat(220))("https://example.com", { ...filtered, maxBytes: 200 })).rejects.toMatchObject({ status: 413 });
    await expect(fetcher("x".repeat(10), { "content-length": "201" })("https://example.com", filtered)).rejects.toMatchObject({ status: 413 });
    const unfiltered = await fetcher("x".repeat(100))("https://example.com", { ...filtered, maxBytes: 100, filter: () => undefined });
    expect(unfiltered.body.length).toBe(100);
    await expect(fetcher("x".repeat(100))("https://example.com", { ...filtered, filter: () => undefined })).rejects.toMatchObject({ status: 413 });
  });

  test("a filter applies only once the body passes maxBytes, from its first byte", async () => {
    const html = `<p>a</p><script>${"x".repeat(40)}</script><p>b</p>`;
    const chunked = (size: number) => createPublicFetcher(publicDns, async () => Object.assign(
      Readable.from(Array.from({ length: Math.ceil(html.length / size) }, (_, i) => Buffer.from(html.slice(i * size, (i + 1) * size)))),
      { headers: { "content-type": "text/html" }, statusCode: 200 }) as unknown as IncomingMessage);
    const withFilter = (maxBytes: number) => ({ ...options, maxBytes, maxInputBytes: 1000, filter: htmlScriptBodyFilter });
    expect((await chunked(7)("https://example.com", withFilter(html.length))).body.toString()).toBe(html);
    let reported = 0;
    const result = await chunked(7)("https://example.com", { ...withFilter(html.length - 1), onBytes(bytes) { reported += bytes; } });
    expect(result.body.toString()).toBe("<p>a</p><script></script><p>b</p>");
    expect(reported).toBeLessThan(html.length);
  });

  test("decodes content before returning it", async () => {
    const fetcher = createPublicFetcher(publicDns, async () => response(gzipSync("article"), { "content-encoding": "gzip" }));
    const result = await fetcher("https://example.com", options);
    expect(result.body.toString()).toBe("article");
    expect(result.headers.has("content-encoding")).toBe(false);
    expect(result.headers.get("content-length")).toBe("7");
  });

  test("reports decoded bytes, not compressed wire bytes, exactly once", async () => {
    const body = "article".repeat(100);
    const compressed = gzipSync(body);
    let reported = 0;
    const fetcher = createPublicFetcher(publicDns, async () => response(compressed, { "content-encoding": "gzip" }));
    const result = await fetcher("https://example.com", { ...options, onBytes(bytes) { reported += bytes; } });
    expect(result.body.length).toBe(body.length);
    expect(reported).toBe(body.length);
    expect(reported).toBeGreaterThan(compressed.length);
  });

  test("a shared decoded-byte budget stops reads and destroys the source immediately", async () => {
    const stream = Object.assign(new PassThrough(), { headers: {}, statusCode: 200 }) as unknown as IncomingMessage;
    const fetcher = createPublicFetcher(publicDns, async () => stream);
    let reported = 0;
    const overflow = new ArchiveFetchError("Shared budget exhausted", 413);
    const result = fetcher("https://example.com", {
      ...options,
      onBytes(bytes) {
        reported += bytes;
        if (reported > 8) throw overflow;
      },
    });
    const failure = result.catch(error => error);
    // Leave the stream open: rejection must not wait for the rest of the body.
    (stream as unknown as PassThrough).write(Buffer.alloc(9));
    expect(await failure).toBe(overflow);
    expect(reported).toBe(9);
    expect(stream.destroyed).toBe(true);
  });

  test("callback rejection after decompression destroys the wire stream", async () => {
    const stream = response(gzipSync("x".repeat(500)), { "content-encoding": "gzip" });
    const fetcher = createPublicFetcher(publicDns, async () => stream);
    const overflow = new ArchiveFetchError("Shared budget exhausted", 413);
    let reported = 0;
    await expect(fetcher("https://example.com", {
      ...options, onBytes(bytes) { reported += bytes; throw overflow; },
    })).rejects.toBe(overflow);
    expect(reported).toBe(500);
    expect(stream.destroyed).toBe(true);
  });

  test("deadline covers stalled DNS and stalled response bodies", async () => {
    const stalledDns = createPublicFetcher(() => new Promise(() => {}));
    await expect(stalledDns("https://example.com", { ...options, timeoutMs: 15 })).rejects.toBeInstanceOf(ArchiveFetchError);
    const stalledBody = createPublicFetcher(publicDns, async () => Object.assign(new PassThrough(), { headers: {}, statusCode: 200 }) as unknown as IncomingMessage);
    await expect(stalledBody("https://example.com", { ...options, timeoutMs: 15 })).rejects.toMatchObject({ status: 504 });
  });

  test("already-cancelled requests never resolve DNS or connect", async () => {
    let called = false;
    const fetcher = createPublicFetcher(async () => { called = true; return publicDns(); });
    const controller = new AbortController();
    controller.abort();
    await expect(fetcher("https://example.com", { ...options, signal: controller.signal })).rejects.toThrow();
    expect(called).toBe(false);
  });
});
