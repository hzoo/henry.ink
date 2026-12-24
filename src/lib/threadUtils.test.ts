import { expect, test } from "bun:test";
import { Client } from "@atcute/client";
import { fetchProcessedThread } from "@/src/lib/threadUtils";

test("asks for replies only, never ancestors", async () => {
	let asked: URLSearchParams | undefined;
	const rpc = new Client({ handler: async path => {
		asked = new URL(path, "https://api.test").searchParams;
		return Response.json({ thread: { post: { uri: "at://did:plc:test/app.bsky.feed.post/a" } } });
	} });
	await fetchProcessedThread("at://did:plc:test/app.bsky.feed.post/a", undefined, rpc);
	expect(asked?.get("parentHeight")).toBe("0");
});
