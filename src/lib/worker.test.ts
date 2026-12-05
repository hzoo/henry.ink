import { describe, expect, test } from "bun:test";
import worker, { type Env } from "./worker";

function makeEnv(onAssetFetch?: (request: Request) => Response): Env {
	return {
		ASSETS: {
			fetch: async (input: RequestInfo | URL) => {
				const req = input instanceof Request ? input : new Request(String(input));
				return onAssetFetch ? onAssetFetch(req) : new Response("asset-ok");
			},
		} as unknown as Fetcher,
		BLUESKY_IDENTIFIER: "",
		BLUESKY_APP_PASSWORD: "",
		BLUESKY_SESSION_KV: {} as KVNamespace,
	};
}

const ctx = {
	waitUntil() {},
	passThroughOnException() {},
} as unknown as ExecutionContext;

describe("henry.ink unified worker routing", () => {
	test("redirects Chrome extension OAuth callback preserving query string", async () => {
		const res = await worker.fetch(
			new Request("https://henry.ink/extension/oauth/callback?code=abc&state=123"),
			makeEnv(),
			ctx,
		);
		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe(
			"https://lbbbgodnfjcndohnhdjkomcckekjpjni.chromiumapp.org/oauth-success?code=abc&state=123",
		);
	});

	test("redirects Firefox extension OAuth callback preserving query string", async () => {
		const res = await worker.fetch(
			new Request("https://henry.ink/extension/ff/oauth/callback?code=xyz&iss=https%3A%2F%2Fbsky.social"),
			makeEnv(),
			ctx,
		);
		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe(
			"https://a041573cc7acb8dfefd50d29e4e96f6fdaa3ce16.extensions.allizom.org/?code=xyz&iss=https%3A%2F%2Fbsky.social",
		);
	});

	test("delegates henry.ink root to ASSETS and strips X-Robots-Tag", async () => {
		const seen: string[] = [];
		const env = makeEnv((req) => {
			seen.push(req.url);
			return new Response("index", {
				status: 200,
				headers: { "X-Robots-Tag": "noindex" },
			});
		});
		const res = await worker.fetch(new Request("https://henry.ink/"), env, ctx);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("index");
		expect(res.headers.get("X-Robots-Tag")).toBeNull();
		expect(seen).toEqual(["https://henry.ink/"]);
	});

	test("dispatches bsky-search.henry.ink to Bluesky search handler instead of ASSETS", async () => {
		let assetCalled = false;
		const env = makeEnv(() => {
			assetCalled = true;
			return new Response("wrong");
		});
		const missingUrl = await worker.fetch(
			new Request("https://bsky-search.henry.ink/", {
				headers: { Origin: "https://henry.ink" },
			}),
			env,
			ctx,
		);
		expect(assetCalled).toBe(false);
		expect(missingUrl.status).toBe(400);
		expect(missingUrl.headers.get("Access-Control-Allow-Origin")).toBe("https://henry.ink");

		const postRes = await worker.fetch(
			new Request("https://bsky-search.henry.ink/?url=https%3A%2F%2Fexample.com", {
				method: "POST",
				headers: { Origin: "chrome-extension://lbbbgodnfjcndohnhdjkomcckekjpjni" },
			}),
			env,
			ctx,
		);
		expect(postRes.status).toBe(405);
		expect(postRes.headers.get("Access-Control-Allow-Origin")).toBe(
			"chrome-extension://lbbbgodnfjcndohnhdjkomcckekjpjni",
		);
	});
});
