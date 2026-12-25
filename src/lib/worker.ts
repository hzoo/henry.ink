import { Client, ClientResponseError } from "@atcute/client";
import { PasswordSession, type PasswordSessionData } from "@atcute/password-session";
import { extractYouTubeVideoId } from "../../henry-ink/embed/youtube";
import { failurePage, FIRST_LOOK_PATH, firstLookHeaders, withFirstLook } from "./first-look";
import { parsePastedSchemePath, parseReaderTarget, readerPathForUrl } from "./reader-url";
import { publicPosts } from "./signed-in-only";

export interface Env {
	ASSETS: Fetcher;
	BLUESKY_IDENTIFIER: string;
	BLUESKY_APP_PASSWORD: string;
	BLUESKY_SESSION_KV: KVNamespace;
	SEARCH_RATE_LIMIT: RateLimit;
	API_ORIGIN?: string;
}

const SESSION_KV_KEY = "bluesky_bot_session";
const BLUESKY_SEARCH_HOST = "bsky-search.henry.ink";

const EXTENSION_OAUTH_REDIRECTS: Record<string, string> = {
	"/extension/oauth/callback":
		"https://lbbbgodnfjcndohnhdjkomcckekjpjni.chromiumapp.org/oauth-success",
	"/extension/ff/oauth/callback":
		"https://a041573cc7acb8dfefd50d29e4e96f6fdaa3ce16.extensions.allizom.org/",
};

const allowedOrigins = [
	"http://127.0.0.1:3003",
	"http://localhost:3003",
	"https://henry.ink",
	"chrome-extension://lbbbgodnfjcndohnhdjkomcckekjpjni",
];

const MAX_SEARCH_URL_LENGTH = 2048;

let isolateSession: PasswordSessionData | undefined;

function corsResponse(
	origin: string | null,
	body: string,
	status: number,
	headers?: Record<string, string>,
): Response {
	const response = new Response(body, { status, headers });
	setCorsHeaders(response, origin);
	return response;
}

function setCorsHeaders(response: Response, origin: string | null): void {
	if (origin && allowedOrigins.includes(origin)) {
		response.headers.set("Access-Control-Allow-Origin", origin);
	}
	response.headers.set("Vary", "Origin");
	response.headers.set("Access-Control-Allow-Methods", "GET");
	response.headers.set("Access-Control-Allow-Headers", "Content-Type");
}

function isSearchTarget(raw: string | null): raw is string {
	if (!raw || raw.length > MAX_SEARCH_URL_LENGTH) return false;
	try {
		const { protocol } = new URL(raw);
		return protocol === "https:" || protocol === "http:";
	} catch {
		return false;
	}
}

async function storedSession(kv: KVNamespace): Promise<PasswordSessionData | undefined> {
	const json = await kv.get(SESSION_KV_KEY);
	if (!json) return undefined;
	try {
		return JSON.parse(json) as PasswordSessionData;
	} catch {
		return undefined;
	}
}

function temporarilyUnavailable(origin: string | null): Response {
	return corsResponse(origin, "Search is temporarily unavailable.", 503, { "Retry-After": "60" });
}

function upstreamFailure(origin: string | null, status: number, headers: Headers, error: string): Response {
	if (status === 429) {
		return corsResponse(origin, "Too many searches. Try again in a minute.", 429, {
			"Retry-After": headers.get("Retry-After") || "60",
		});
	}
	if (status === 401) {
		return corsResponse(origin, "Authentication failed. Check credentials or try again.", 401);
	}
	if (status >= 500) return temporarilyUnavailable(origin);
	return corsResponse(origin, `Bluesky API error: ${error}`, 500);
}

// A dead session is replaced by the next login, never deleted: another isolate
// may already have written a newer one to the same key.
async function searchAsBot(
	env: Env,
	ctx: ExecutionContext,
	url: string,
	saved: PasswordSessionData | undefined,
) {
	let refreshFailure: unknown;
	const options = {
		onUpdate(data: PasswordSessionData) {
			isolateSession = data;
			ctx.waitUntil(
				env.BLUESKY_SESSION_KV.put(SESSION_KV_KEY, JSON.stringify(data)).catch(
					(saveError: Error) => console.error("Error saving session to KV:", saveError),
				),
			);
		},
		onUpdateFailure(_data: PasswordSessionData, error: unknown) {
			refreshFailure = error;
		},
		onDelete() {
			isolateSession = undefined;
		},
	};
	const search = (session: PasswordSession) =>
		new Client({ handler: session }).get("app.bsky.feed.searchPosts", {
			params: { q: "*", url: url as `https://${string}`, sort: "top", limit: 100 },
		});

	if (saved) {
		const result = await search(new PasswordSession(saved, options));
		const rejected = !result.ok &&
			(result.status === 401 || result.data.error === "ExpiredToken" || result.data.error === "InvalidToken");
		if (!rejected) return result;
		if (refreshFailure) throw refreshFailure;
	}
	const session = await PasswordSession.login(
		{
			service: "https://bsky.social",
			identifier: env.BLUESKY_IDENTIFIER,
			password: env.BLUESKY_APP_PASSWORD,
		},
		options,
	);
	return search(session);
}

async function handleBlueskySearch(
	request: Request,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response> {
	const origin = request.headers.get("Origin");
	const cache = typeof caches !== "undefined" ? caches.default : undefined;

	if (request.method !== "GET") {
		return corsResponse(origin, "Method Not Allowed", 405);
	}

	try {
		const url = new URL(request.url).searchParams.get("url");
		if (!isSearchTarget(url)) {
			return corsResponse(origin, "Missing or invalid url query parameter", 400);
		}

		const cacheKey = new Request(
			new URL(`/search?url=${encodeURIComponent(url)}`, request.url),
		);

		const cachedResponse = cache ? await cache.match(cacheKey) : undefined;
		if (cachedResponse) {
			const response = new Response(cachedResponse.body, cachedResponse);
			setCorsHeaders(response, origin);
			return response;
		}

		const client = request.headers.get("CF-Connecting-IP") || "unknown";
		const { success } = await env.SEARCH_RATE_LIMIT.limit({ key: client });
		if (!success) {
			return corsResponse(origin, "Too many searches. Try again in a minute.", 429, {
				"Retry-After": "60",
			});
		}

		let stored: PasswordSessionData | undefined;
		try {
			stored = await storedSession(env.BLUESKY_SESSION_KV);
		} catch (kvError: unknown) {
			console.error("Error loading session from KV:", kvError);
			if (!isolateSession) return temporarilyUnavailable(origin);
		}

		const result = await searchAsBot(env, ctx, url, stored ?? isolateSession);
		if (!result.ok) {
			console.error("Bluesky API error:", result.status, result.data.error);
			return upstreamFailure(origin, result.status, result.headers, result.data.error);
		}
		const { data } = result;

		const response = new Response(JSON.stringify({ ...data, posts: publicPosts(data.posts) }), {
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": "public, max-age=600",
			},
			status: 200,
		});

		if (cache) {
			ctx.waitUntil(cache.put(cacheKey, response.clone()));
		}

		setCorsHeaders(response, origin);
		return response;
	} catch (error: unknown) {
		console.error("Worker error:", error);
		return error instanceof ClientResponseError
			? upstreamFailure(origin, error.status, error.headers, error.error)
			: temporarilyUnavailable(origin);
	}
}

function failedPage(status: number, source: string, retryAfter?: string | null): Response {
	return new Response(failurePage(status, source, retryAfter), {
		status, headers: { ...firstLookHeaders("default-src 'none'; script-src 'none'"), "Cache-Control": "no-store" },
	});
}

async function handlePage(request: Request, env: Env): Promise<Response> {
	const target = parseReaderTarget(new URL(request.url).searchParams.get("url") ?? "")?.targetUrl;
	if (!target) return new Response("Not Found", { status: 404 });
	if (request.headers.get("Sec-Fetch-Dest") !== "iframe") {
		return new Response(null, { status: 302, headers: { Location: readerPathForUrl(target), "Cache-Control": "no-store", Vary: "Sec-Fetch-Dest" } });
	}
	const headers = new Headers({ Accept: "text/html" });
	const reader = request.headers.get("CF-Connecting-IP");
	if (reader) headers.set("x-real-ip", reader);
	try {
		const page = await fetch(`${env.API_ORIGIN ?? "https://api.henry.ink"}/api/page?url=${encodeURIComponent(target)}`, {
			headers, redirect: "manual", signal: request.signal,
		});
		const policy = page.headers.get("Content-Security-Policy");
		if (page.ok && policy?.includes("script-src 'none'") && policy.includes("sandbox")) {
			const response = new Response(page.body, page);
			response.headers.append("Vary", "Sec-Fetch-Dest");
			return response;
		}
		await page.body?.cancel();
		return failedPage(page.ok ? 502 : page.status, target, page.headers.get("Retry-After"));
	} catch (error) {
		console.error("Article page failed:", error);
		return failedPage(502, target);
	}
}

async function withArticle(url: URL, response: Response): Promise<Response> {
	const target = parseReaderTarget(url.pathname + url.search)?.targetUrl;
	if (!target || extractYouTubeVideoId(target) || response.status !== 200
		|| !response.headers.get("Content-Type")?.startsWith("text/html")) return response;
	const headers = new Headers(response.headers);
	for (const name of ["Content-Length", "ETag", "Last-Modified"]) headers.delete(name);
	return new Response(withFirstLook(await response.text(), target), { status: 200, headers });
}

export default {
	async fetch(
		request: Request,
		env: Env,
		ctx: ExecutionContext,
	): Promise<Response> {
		const url = new URL(request.url);
		if (url.hostname.toLowerCase() === BLUESKY_SEARCH_HOST) {
			return handleBlueskySearch(request, env, ctx);
		}

		const oauthTarget = EXTENSION_OAUTH_REDIRECTS[url.pathname];
		if (oauthTarget) {
			return Response.redirect(`${oauthTarget}${url.search}`, 302);
		}

		if (url.pathname === FIRST_LOOK_PATH && request.method === "GET") return handlePage(request, env);

		const pasted = parsePastedSchemePath(url);
		if (pasted) {
			if (pasted.protocol === "https:") {
				return new Response(null, {
					status: 308,
					headers: {
						Location: pasted.canonicalPath,
						"X-Robots-Tag": "noindex",
					},
				});
			}
			// Explicit http:// paths cannot 308 to /http:// (Cloudflare merges // -> /);
			// serve the SPA shell directly with noindex so Static Assets does not 307 to /http%3A/.
			const indexReq = new Request(new URL("/", url.origin), {
				method: request.method,
				headers: [...request.headers].filter(([name]) => !name.startsWith("if-")),
			});
			const indexRes = await env.ASSETS.fetch(indexReq);
			const response = new Response(indexRes.body, indexRes);
			response.headers.set("X-Robots-Tag", "noindex");
			return request.method === "GET" ? withArticle(url, response) : response;
		}

		const wholeShell = new Request(request);
		if (request.method === "GET" && parseReaderTarget(url.pathname + url.search)) {
			for (const name of ["If-None-Match", "If-Modified-Since"]) wholeShell.headers.delete(name);
		}
		const assetResponse = await env.ASSETS.fetch(wholeShell);
		// Build files run the Worker because the asset server answers a missing one with the SPA shell.
		if (url.pathname.startsWith("/assets/") && assetResponse.headers.get("Content-Type")?.startsWith("text/html")) {
			return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
		}
		if (url.pathname === "/") {
			const response = new Response(assetResponse.body, assetResponse);
			response.headers.delete("X-Robots-Tag");
			return response;
		}
		return request.method === "GET" ? withArticle(url, assetResponse) : assetResponse;
	},
};
