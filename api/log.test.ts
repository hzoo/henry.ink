import { expect, spyOn, test } from "bun:test";
import { ArchiveFetchError } from "@/api/archive/public-fetch";
import { createArchiveService } from "@/api/archive/processor";
import { failureForLog } from "@/api/log";

const address = "https://reader.example/private/path?share=secret-token";

test("a failure is logged without the address being read", () => {
  const error = Object.assign(new TypeError(`Unable to connect to ${address}`), { path: address });
  const line = failureForLog(error);
  expect(line).toStartWith("TypeError\n");
  expect(line).not.toContain("reader.example");
  expect(failureForLog(new ArchiveFetchError("Page not found", 404))).toBe("404 Page not found");
});

test("captures log the site and never the rest of the address", async () => {
  const lines: unknown[][] = [];
  const spies = (["log", "error"] as const).map(kind => spyOn(console, kind).mockImplementation((...line) => { lines.push(line); }));
  try {
    const capture = (html: string) => createArchiveService(async () => {
      if (!html) throw Object.assign(new TypeError(address), { path: address });
      return { fullHTMLContent: html, cssSources: [], pageData: { baseUrl: address, strippedScripts: false, metadata: { title: "Page", url: address } } };
    });
    await capture("<!doctype html><title>Page</title><p>Words</p>")(address);
    await capture("")(address).catch(() => {});
  } finally { spies.forEach(spy => spy.mockRestore()); }
  const logged = Bun.inspect(lines);
  expect(logged).toContain("reader.example");
  expect(logged).not.toContain("private/path");
  expect(logged).not.toContain("secret-token");
});
