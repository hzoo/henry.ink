import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { PasswordSessionData } from "@atcute/password-session";
import { firstLookHeaders } from "./first-look";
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

function blueskyApi(session: PasswordSessionData, posts: object[] = []) {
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
			if (url.pathname.endsWith("app.bsky.feed.searchPosts")) return json({ posts });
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
		expect(api.calls).toHaveLength(1);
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

	test("never sends out posts whose author shows them only to signed-in people", async () => {
		const at = (id: string, val?: string) => ({ uri: `at://did:plc:test/app.bsky.feed.post/${id}`, author: { did: "did:plc:test", labels: val ? [{ val }] : [] } });
		const api = blueskyApi(account, [at("open"), at("hidden", "!no-unauthenticated"), at("other", "bot")]);
		restores.push(api.restore);
		const response = await search("https://example.com/labels", makeEnv(undefined, { BLUESKY_SESSION_KV: sessionKv(account).kv }), undefined, await coldWorker());
		const { posts } = await response.json() as { posts: { uri: string }[] };
		expect(posts.map(post => post.uri.split("/").pop())).toEqual(["open", "other"]);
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

	// Scripted upstream: the stored access token is accepted only while `expired` is false.
	function scripted(options: {
		expired?: boolean;
		refresh?: () => Response;
		login?: () => Response;
		searchFailure?: () => Response;
	}) {
		const fresh = { ...account, accessJwt: jwt(7200), refreshJwt: jwt(90000) };
		const calls: string[] = [];
		const spy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(
			async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
				const name = new URL(input instanceof Request ? input.url : String(input)).pathname.split(".").at(-1)!;
				calls.push(name);
				if (name === "refreshSession") return options.refresh ? options.refresh() : Response.json(fresh);
				if (name === "createSession") return options.login ? options.login() : Response.json(fresh);
				if (name === "searchPosts") {
					if (options.searchFailure) return options.searchFailure();
					const token = new Headers(init?.headers).get("authorization");
					return options.expired && token === `Bearer ${account.accessJwt}`
						? Response.json({ error: "ExpiredToken", message: "Token has expired" }, { status: 400 })
						: Response.json({ posts: [] });
				}
				throw new Error(`Unexpected request: ${name}`);
			},
			{ preconnect: globalThis.fetch.preconnect },
		));
		restores.push(() => spy.mockRestore());
		const errors = spyOn(console, "error").mockImplementation(() => {});
		restores.push(() => errors.mockRestore());
		return { calls, fresh };
	}

	async function run(store: ReturnType<typeof sessionKv>) {
		const res = await search("https://example.com/session", makeEnv(undefined, { BLUESKY_SESSION_KV: store.kv }), undefined, await coldWorker());
		await Bun.sleep(0);
		return res;
	}
	const stored = async (store: ReturnType<typeof sessionKv>) =>
		JSON.parse((await store.kv.get("bluesky_bot_session")) ?? "null") as PasswordSessionData | null;

	test("refreshes an expired session and stores the new tokens", async () => {
		const api = scripted({ expired: true });
		const store = sessionKv(account);
		expect((await run(store)).status).toBe(200);
		expect(api.calls).toEqual(["searchPosts", "refreshSession", "searchPosts"]);
		expect((await stored(store))?.refreshJwt).toBe(api.fresh.refreshJwt);
	});

	test("keeps the session and answers 503 when a refresh fails temporarily", async () => {
		for (const refresh of [
			() => Response.json({ error: "InternalServerError" }, { status: 500 }),
			(): Response => { throw new TypeError("network down"); },
		]) {
			const api = scripted({ expired: true, refresh });
			const store = sessionKv(account);
			const res = await run(store);
			expect(res.status).toBe(503);
			expect(res.headers.get("Retry-After")).toBe("60");
			expect(api.calls).toEqual(["searchPosts", "refreshSession"]);
			expect(await stored(store)).toEqual(account);
		}
	});

	test("logs in again when Bluesky says the session is dead", async () => {
		const api = scripted({ expired: true, refresh: () => Response.json({ error: "ExpiredToken", message: "Token has been revoked" }, { status: 400 }) });
		const store = sessionKv(account);
		expect((await run(store)).status).toBe(200);
		expect(api.calls).toEqual(["searchPosts", "refreshSession", "createSession", "searchPosts"]);
		expect((await stored(store))?.refreshJwt).toBe(api.fresh.refreshJwt);
	});

	test("passes on upstream rate limits and reports upstream outages as temporary", async () => {
		const limited = () => Response.json({ error: "RateLimitExceeded" }, { status: 429, headers: { "Retry-After": "17" } });
		const down = () => Response.json({ error: "UpstreamFailure" }, { status: 502 });
		for (const [options, status, retry] of [
			[{ searchFailure: limited }, 429, "17"],
			[{ expired: true, refresh: limited }, 429, "17"],
			[{ searchFailure: down }, 503, "60"],
		] as const) {
			scripted(options);
			const store = sessionKv(account);
			const res = await run(store);
			expect([res.status, res.headers.get("Retry-After")]).toEqual([status, retry]);
			expect(await stored(store)).toEqual(account);
		}
		scripted({ login: limited });
		expect((await run(sessionKv())).status).toBe(429);
		scripted({ login: down });
		expect((await run(sessionKv())).status).toBe(503);
		scripted({ login: () => Response.json({ error: "AuthenticationRequired" }, { status: 401 }) });
		expect((await run(sessionKv())).status).toBe(401);
	});

	test("answers 404 for a missing build file instead of the app shell", async () => {
		const env = makeEnv(() => new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=31536000, immutable" } }));
		const res = await worker.fetch(new Request("https://henry.ink/assets/gone-abc123.js"), env, ctx);
		expect(res.status).toBe(404);
		expect(res.headers.get("Cache-Control")).toBe("no-store");
		const present = makeEnv(() => new Response("export {}", { headers: { "Content-Type": "text/javascript" } }));
		expect((await worker.fetch(new Request("https://henry.ink/assets/here.js"), present, ctx)).status).toBe(200);
	});
});

describe("reading before the app loads", () => {
	const shell = () => new Response('<body><div id="app"></div></body>', { headers: { "Content-Type": "text/html", "Content-Length": "33" } });
	const open = (path: string, init?: RequestInit, env = makeEnv(shell)) => worker.fetch(new Request(`https://henry.ink${path}`, init), env, ctx);

	test("puts the article in the shell of a reader page and nowhere else", async () => {
		const html = await (await open("/example.com/a%22b?q=1&post=abc")).text();
		expect(html).toContain('src="/page?url=https%3A%2F%2Fexample.com%2Fa%2522b%3Fq%3D1"');
		expect(html).not.toContain("allow-scripts");
		expect(await (await open("/http://example.com/a")).text()).toContain("/page?url=http%3A%2F%2Fexample.com%2Fa");
		for (const path of ["/", "/profile/someone.example", "/www.youtube.com/watch?v=H4LosXgKX4g", "/not-an-address"]) {
			expect(await (await open(path)).text()).toBe('<body><div id="app"></div></body>');
		}
	});

	test("a browser's kept copy of the shell never outlives a change to the frame around the article", async () => {
		const asked: (string | null)[] = [];
		const env = makeEnv(request => {
			asked.push(request.headers.get("If-None-Match"));
			return new Response('<div id="app"></div>', { headers: { "Content-Type": "text/html", ETag: '"shell"', "Last-Modified": "now" } });
		});
		for (const path of ["/example.com/a", "/http://example.com/a"]) {
			const response = await open(path, { headers: { "If-None-Match": '"shell"' } }, env);
			expect([response.headers.get("ETag"), response.headers.get("Last-Modified")]).toEqual([null, null]);
		}
		expect(asked).toEqual([null, null]);
	});

	test("passes the article on under the reader's own address, only with its policy", async () => {
		const asked: Request[] = [];
		let answer = () => new Response("<p>Article</p>", { headers: firstLookHeaders("script-src 'none'") });
		const upstream = spyOn(globalThis, "fetch").mockImplementation((async (input: string, init: RequestInit) => {
			asked.push(new Request(input, init));
			return answer();
		}) as unknown as typeof fetch);
		const page = () => open("/page?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1", { headers: { "Sec-Fetch-Dest": "iframe", "CF-Connecting-IP": "203.0.113.9", "x-real-ip": "198.51.100.1", Cookie: "a=b" } });
		try {
			const passed = await page();
			expect(passed.headers.get("Vary")).toContain("Sec-Fetch-Dest");
			expect(await passed.text()).toBe("<p>Article</p>");
			expect(asked[0].url).toBe("https://api.henry.ink/api/page?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1");
			expect(asked[0].headers.get("x-real-ip")).toBe("203.0.113.9");
			expect(asked[0].headers.get("cookie")).toBeNull();
			answer = () => new Response("<script>1</script>", { headers: { "Content-Type": "text/html" } });
			const unguarded = await page();
			expect(unguarded.status).toBe(502);
			expect(await unguarded.text()).not.toContain("<script>");
			answer = () => Response.json({}, { status: 429, headers: { "Retry-After": "2" } });
			const busy = await page();
			expect(busy.status).toBe(429);
			expect(await busy.text()).toContain('content="429" data-retry-after="2"');
		} finally {
			upstream.mockRestore();
		}
	});

	test("sends someone who opens the bare page to the reader, and refuses other addresses", async () => {
		for (const headers of [{ "Sec-Fetch-Dest": "document" }, {}] as Record<string, string>[]) {
			const direct = await open("/page?url=https%3A%2F%2Fexample.com%2Fa", { headers });
			expect([direct.status, direct.headers.get("Location"), direct.headers.get("Vary")]).toEqual([302, "/example.com/a", "Sec-Fetch-Dest"]);
		}
		for (const url of ["", "javascript:alert(1)", "http://127.0.0.1/", "https://user:pw@example.com/"]) {
			expect((await open(`/page?url=${encodeURIComponent(url)}`)).status).toBe(404);
		}
	});
});
