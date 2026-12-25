import { expect, test } from "bun:test";

test("drops in-page anchors but keeps hash routes", async () => {
	Object.assign(globalThis, { window: { matchMedia: () => ({ matches: false }) } });
	const { pageUrl } = await import("./messaging");
	expect(pageUrl("https://a.example/post#comments")).toBe("https://a.example/post");
	expect(pageUrl("https://a.example/post?q=1#")).toBe("https://a.example/post?q=1");
	expect(pageUrl("https://a.example/#/route#x")).toBe("https://a.example/#/route#x");
	expect(pageUrl("https://a.example/#!/route")).toBe("https://a.example/#!/route");
	expect(pageUrl("https://a.example/post")).toBe("https://a.example/post");
});
