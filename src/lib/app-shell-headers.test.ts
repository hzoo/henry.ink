import { expect, test } from "bun:test";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../henry-ink");

test("the app shell policy allows exactly the inline scripts index.html ships and the analytics beacon", async () => {
	const html = await Bun.file(`${root}/index.html`).text();
	const headers = await Bun.file(`${root}/public/_headers`).text();
	const policy = /^\/\*\n(?:[ \t]+.*\n)*?[ \t]+Content-Security-Policy: (.*)$/m.exec(headers)?.[1];
	expect(policy).toBeDefined();
	const scriptSources = /(?:^|; )script-src ([^;]*)/.exec(policy!)?.[1].split(" ");
	const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, body]) =>
		`'sha256-${new Bun.CryptoHasher("sha256").update(body).digest("base64")}'`);
	expect(inline.length).toBeGreaterThan(0);
	expect(scriptSources).toEqual(["'self'", ...inline, "https://static.cloudflareinsights.com"]);
	expect(/(?:^|; )connect-src ([^;]*)/.exec(policy!)?.[1].split(" ")).toContain("https://cloudflareinsights.com");
	for (const directive of ["object-src 'none'", "base-uri 'none'",
		// WebKit applies the shell's inherited frame-ancestors to the article's blob frame: 'none' blanks Page mode in Safari.
		"frame-ancestors 'self'"]) {
		expect(policy).toContain(directive);
	}
});

test("build files are cached for good and henry.ink insists on HTTPS", async () => {
	const headers = await Bun.file(`${root}/public/_headers`).text();
	expect(headers).toMatch(/^\/assets\/\*\n[ \t]+Cache-Control: public, max-age=31536000, immutable$/m);
	expect(headers).toMatch(/^\/\*\n(?:[ \t]+.*\n)*?[ \t]+Strict-Transport-Security: max-age=31536000$/m);
});
