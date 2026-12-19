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
	for (const directive of ["object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"]) {
		expect(policy).toContain(directive);
	}
});
