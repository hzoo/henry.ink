import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import type { AppBskyFeedDefs } from "@atcute/bluesky";

function fakePost(embed: unknown): AppBskyFeedDefs.PostView {
	return {
		uri: "at://did:plc:test/app.bsky.feed.post/123",
		cid: "bafyrei",
		author: { did: "did:plc:test", handle: "test.bsky.social" },
		record: { $type: "app.bsky.feed.post", text: "hi", createdAt: "2026-01-01T00:00:00Z" },
		indexedAt: "2026-01-01T00:00:00Z",
		embed: embed as AppBskyFeedDefs.PostView["embed"],
	};
}

describe("PostEmbed malformed input guards", () => {
	test("never throws when rendering partial or malformed embed payloads", async () => {
		const dom = new JSDOM('<!doctype html><body><div id="mount"></div></body>', { url: "https://henry.ink/" });
		dom.window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof dom.window.matchMedia;
		const prior = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
		Object.assign(globalThis, { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage });
		try {
			const { h, render } = await import("preact");
			const { PostEmbed } = await import("@/src/components/post/PostEmbed");
			const mount = dom.window.document.querySelector("#mount") as HTMLElement;
			const malformed = [
				{ $type: "app.bsky.embed.images#view" },
				{ $type: "app.bsky.embed.external#view" },
				{ $type: "app.bsky.embed.record#view" },
				{ $type: "app.bsky.embed.record#view", record: { $type: "app.bsky.embed.record#viewRecord" } },
				{ $type: "app.bsky.embed.record#view", record: { $type: "app.bsky.embed.record#unknown" } },
				{ $type: "app.bsky.embed.recordWithMedia#view" },
			];
			for (const embed of malformed) {
				expect(() => render(h(PostEmbed, { post: fakePost(embed) }), mount)).not.toThrow();
			}
			render(null, mount);
		} finally {
			Object.assign(globalThis, prior);
			dom.window.close();
		}
	});
});
