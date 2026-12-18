import { Client } from "@atcute/client";
import { PasswordSession, type PasswordSessionData } from "@atcute/password-session";
import { parsePastedSchemePath } from "./reader-url";

export interface Env {
	ASSETS: Fetcher;
	BLUESKY_IDENTIFIER: string;
	BLUESKY_APP_PASSWORD: string;
	BLUESKY_SESSION_KV: KVNamespace;
	SEARCH_RATE_LIMIT: RateLimit;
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

function searchCacheUrl(raw: string | null): string | null {
	if (!raw || raw.length > MAX_SEARCH_URL_LENGTH) return null;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
		return parsed.href;
	} catch {
		return null;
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

function forgetSession(env: Env, ctx: ExecutionContext): void {
	isolateSession = undefined;
	ctx.waitUntil(
		env.BLUESKY_SESSION_KV.delete(SESSION_KV_KEY).catch(
			(deleteError: Error) => console.error("Error deleting session from KV:", deleteError),
		),
	);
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
		const cacheUrl = searchCacheUrl(url);
		if (!url || !cacheUrl) {
			return corsResponse(origin, "Missing or invalid url query parameter", 400);
		}

		const cacheKey = new Request(
			new URL(`/search?url=${encodeURIComponent(cacheUrl)}`, request.url),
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
			if (!isolateSession) {
				return corsResponse(origin, "Search is temporarily unavailable.", 503, {
					"Retry-After": "60",
				});
			}
		}

		const session = await PasswordSession.login(
			{
				service: "https://bsky.social",
				identifier: env.BLUESKY_IDENTIFIER,
				password: env.BLUESKY_APP_PASSWORD,
			},
			{
				session: stored ?? isolateSession,
				onUpdate(data) {
					isolateSession = data;
					if (data.accessJwt === stored?.accessJwt && data.refreshJwt === stored.refreshJwt) return;
					stored = data;
					ctx.waitUntil(
						env.BLUESKY_SESSION_KV.put(SESSION_KV_KEY, JSON.stringify(data)).catch(
							(saveError: Error) => console.error("Error saving session to KV:", saveError),
						),
					);
				},
				onDelete() {
					forgetSession(env, ctx);
				},
			},
		);

		const rpc = new Client({ handler: session });
		const { ok, data } = await rpc.get("app.bsky.feed.searchPosts", {
			params: {
				q: "*",
				url: url as `https://${string}`,
				sort: "top",
				limit: 100,
			},
		});

		if (!ok) {
			console.error("Bluesky API error:", data);
			const dataObj = data as { error?: string };
			if (
				dataObj.error?.includes("AuthRequired") ||
				dataObj.error?.includes("AuthInvalid") ||
				dataObj.error?.includes("ExpiredToken")
			) {
				console.error(
					"Authentication failed after refresh. Clearing session from KV.",
				);
				forgetSession(env, ctx);
				return corsResponse(origin, "Authentication failed. Check credentials or try again.", 401);
			}
			return corsResponse(origin, `Bluesky API error: ${dataObj.error || "Unknown error"}`, 500);
		}

		const response = new Response(JSON.stringify(data), {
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
		if (
			error instanceof Error &&
			(error.message.includes("InvalidIdentifier") ||
				error.message.includes("InvalidPassword") ||
				error.message.includes("Authentication Required"))
		) {
			return corsResponse(
				origin,
				"Authentication failed. Check your BLUESKY_IDENTIFIER and BLUESKY_APP_PASSWORD secrets/environment variables.",
				401,
			);
		}
		return corsResponse(origin, "Worker error: Failed to perform search.", 500);
	}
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
				headers: request.headers,
			});
			const indexRes = await env.ASSETS.fetch(indexReq);
			const response = new Response(indexRes.body, indexRes);
			response.headers.set("X-Robots-Tag", "noindex");
			return response;
		}

		const assetResponse = await env.ASSETS.fetch(request);
		if (url.pathname === "/") {
			const response = new Response(assetResponse.body, assetResponse);
			response.headers.delete("X-Robots-Tag");
			return response;
		}
		return assetResponse;
	},
};
