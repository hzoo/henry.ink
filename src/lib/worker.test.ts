import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { PasswordSessionData } from "@atcute/password-session";
import worker, { type Env } from "./worker";

function makeEnv(onAssetFetch?: (request: Request) => Response, overrides: Partial<Env> = {}): Env {
	return {
		SEARCH_RATE_LIMIT: { limit: async () => ({ success: true }) },
		ASSETS: {
			fetch: async (input: RequestInfo | URL) => {
				const req = input instanceof Request ? input : new Request(String(input));
				return onAssetFetch ? onAssetFetch(req) : new Response("asset-ok");
			},
		} as unknown as Fetcher,
		BLUESKY_IDENTIFIER: "",
		BLUESKY_APP_PASSWORD: "",
		BLUESKY_SESSION_KV: {} as KVNamespace,
		...overrides,
	};
}

const SEARCH_ORIGIN = "https://bsky-search.henry.ink";
let coldWorkers = 0;
const coldWorker = async () =>
	(await import(`./worker?cold=${coldWorkers++}`) as { default: typeof worker }).default;
const search = (target: string, env: Env, ip = "203.0.113.9", instance = worker) =>
	instance.fetch(
		new Request(`${SEARCH_ORIGIN}/?url=${encodeURIComponent(target)}`, {
			headers: { Origin: "https://henry.ink", "CF-Connecting-IP": ip },
		}),
		env,
		ctx,
	);

function jwt(expiresInSeconds: number): string {
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	return `${part({ alg: "none" })}.${part({ exp: Math.floor(Date.now() / 1000) + expiresInSeconds })}.sig`;
}

function sessionKv(initial?: PasswordSessionData) {
	const puts: string[] = [];
	let value = initial ? JSON.stringify(initial) : null;
	let failing = false;
	const kv = {
		get: async () => {
			if (failing) throw new Error("KV unavailable");
			return value;
		},
		put: async (_key: string, next: string) => {
			puts.push(next);
			value = next;
		},
		delete: async () => {
			value = null;
		},
	} as unknown as KVNamespace;
	return { kv, puts, fail: (state: boolean) => { failing = state; } };
}

function blueskyApi(session: PasswordSessionData) {
	const calls: URL[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(
		async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : String(input));
			calls.push(url);
			const json = (body: object) => new Response(JSON.stringify(body), {
				headers: { "Content-Type": "application/json" },
			});
			if (url.pathname.endsWith("com.atproto.server.createSession")) return json(session);
			if (url.pathname.endsWith("com.atproto.server.getSession")) {
				return json({ did: session.did, handle: session.handle, active: true });
			}
			if (url.pathname.endsWith("app.bsky.feed.searchPosts")) return json({ posts: [] });
			throw new Error(`Unexpected request: ${init?.method} ${url}`);
		},
		{ preconnect: globalThis.fetch.preconnect },
	));
	return { calls, named: (nsid: string) => calls.filter(url => url.pathname.endsWith(nsid)), restore: () => spy.mockRestore() };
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

	test("canonicalizes pasted https:// and collapsed https:/ URLs via 308 without open redirects", async () => {
		const res = await worker.fetch(
			new Request("https://henry.ink/https:/ciechanow.ski/mechanical-watch/?a=1&post=rkey1"),
			makeEnv(),
			ctx,
		);
		expect(res.status).toBe(308);
		expect(res.headers.get("Location")).toBe("/ciechanow.ski/mechanical-watch/?a=1&post=rkey1");
		expect(res.headers.get("X-Robots-Tag")).toBe("noindex");

		const encoded = await worker.fetch(
			new Request("https://henry.ink/https%3A/ciechanow.ski/mechanical-watch/"),
			makeEnv(),
			ctx,
		);
		expect(encoded.status).toBe(308);
		expect(encoded.headers.get("Location")).toBe("/ciechanow.ski/mechanical-watch/");

		// Never turns https:///evil into protocol-relative //evil
		const triple = await worker.fetch(
			new Request("https://henry.ink/https:///evil.com/path"),
			makeEnv(),
			ctx,
		);
		expect(triple.status).toBe(308);
		expect(triple.headers.get("Location")).toBe("/evil.com/path");

		// Preserves raw query bytes verbatim and rejects IP literals
		const rawQuery = await worker.fetch(
			new Request("https://henry.ink/https:/example.com/a?token=a%2fb&tag=one+two"),
			makeEnv(),
			ctx,
		);
		expect(rawQuery.status).toBe(308);
		expect(rawQuery.headers.get("Location")).toBe("/example.com/a?token=a%2fb&tag=one+two");

		const ipLiteral = await worker.fetch(
			new Request("https://henry.ink/https:/127.0.0.1/admin"),
			makeEnv(() => new Response("spa-shell", { status: 200 })),
			ctx,
		);
		expect(ipLiteral.status).toBe(200);

		// Serves SPA shell directly for explicit http:// paths so Cloudflare slash-merging never loops
		const httpRes = await worker.fetch(
			new Request("https://henry.ink/http:/johnsalvatier.org/writing"),
			makeEnv(() => new Response("spa-shell", { status: 200 })),
			ctx,
		);
		expect(httpRes.status).toBe(200);
		expect(httpRes.headers.get("X-Robots-Tag")).toBe("noindex");
	});

	test("sends Vary: Origin with per-origin CORS headers", async () => {
		const res = await worker.fetch(new Request(`${SEARCH_ORIGIN}/`, { headers: { Origin: "https://henry.ink" } }), makeEnv(), ctx);
		expect(res.headers.get("Vary")).toBe("Origin");
	});
});

describe("Bluesky search proxy", () => {
	const restores: (() => void)[] = [];
	afterEach(() => { for (const restore of restores.splice(0)) restore(); });

	const account: PasswordSessionData = {
		service: "https://bsky.social",
		accessJwt: jwt(3600),
		refreshJwt: jwt(86400),
		handle: "bot.test",
		did: "did:plc:bot",
		active: true,
	};

	test("rejects targets that are not bounded http(s) URLs before any upstream work", async () => {
		const limited: string[] = [];
		const env = makeEnv(undefined, {
			SEARCH_RATE_LIMIT: { limit: async ({ key }) => { limited.push(key); return { success: true }; } },
		});
		for (const target of ["javascript:alert(1)", "not a url", "ftp://example.com/a", `https://example.com/${"a".repeat(2048)}`]) {
			expect((await search(target, env)).status).toBe(400);
		}
		expect(limited).toEqual([]);
	});

	test("answers 429 per client address without touching the session store", async () => {
		const keys: string[] = [];
		const store = sessionKv(account);
		const api = blueskyApi(account);
		restores.push(api.restore);
		const env = makeEnv(undefined, {
			BLUESKY_SESSION_KV: store.kv,
			SEARCH_RATE_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success: false }; } },
		});
		const res = await search("https://example.com/limited", env, "198.51.100.4");
		expect(res.status).toBe(429);
		expect(res.headers.get("Retry-After")).toBe("60");
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://henry.ink");
		expect(keys).toEqual(["198.51.100.4"]);
		expect(api.calls).toEqual([]);
	});

	test("reuses a stored session without rewriting it and asks for 100 posts", async () => {
		const store = sessionKv(account);
		const api = blueskyApi(account);
		restores.push(api.restore);
		const env = makeEnv(undefined, { BLUESKY_SESSION_KV: store.kv });
		const res = await search("https://example.com/article", env);
		await Bun.sleep(0);
		expect(res.status).toBe(200);
		expect(api.named("createSession")).toHaveLength(0);
		expect(api.named("getSession")).toHaveLength(1);
		expect(api.named("searchPosts")[0].searchParams.get("limit")).toBe("100");
		expect(api.named("searchPosts")[0].searchParams.get("url")).toBe("https://example.com/article");
		expect(store.puts).toEqual([]);
	});

	test("caches each spelling of a target under the exact URL that was searched", async () => {
		const entries = new Map<string, Response>();
		Object.assign(globalThis, { caches: { default: {
			match: async (key: Request) => entries.get(key.url)?.clone(),
			put: async (key: Request, value: Response) => { entries.set(key.url, value); },
		} } });
		restores.push(() => { delete (globalThis as { caches?: unknown }).caches; });
		const api = blueskyApi(account);
		restores.push(api.restore);
		const env = makeEnv(undefined, { BLUESKY_SESSION_KV: sessionKv(account).kv });
		for (const target of ["https://example.com", "https://example.com/", "https://EXAMPLE.com/", "https://example.com"]) {
			expect((await search(target, env)).status).toBe(200);
		}
		expect(api.named("searchPosts").map(url => url.searchParams.get("url"))).toEqual([
			"https://example.com", "https://example.com/", "https://EXAMPLE.com/",
		]);
	});

	test("logs in once, stores the session, and survives a session store outage from memory", async () => {
		const store = sessionKv();
		const api = blueskyApi(account);
		restores.push(api.restore);
		const env = makeEnv(undefined, { BLUESKY_SESSION_KV: store.kv });
		const instance = await coldWorker();
		expect((await search("https://example.com/first", env, undefined, instance)).status).toBe(200);
		expect(api.named("createSession")).toHaveLength(1);
		expect(store.puts).toHaveLength(1);

		store.fail(true);
		expect((await search("https://example.com/second", env, undefined, instance)).status).toBe(200);
		expect(api.named("createSession")).toHaveLength(1);
	});

	test("answers 503 instead of logging in when the session store is unreachable", async () => {
		const store = sessionKv();
		store.fail(true);
		const api = blueskyApi(account);
		restores.push(api.restore);
		const res = await search("https://example.com/cold", makeEnv(undefined, { BLUESKY_SESSION_KV: store.kv }), undefined, await coldWorker());
		expect(res.status).toBe(503);
		expect(api.calls).toEqual([]);
	});
});
