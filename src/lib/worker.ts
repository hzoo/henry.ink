import { Client } from "@atcute/client";
import { PasswordSession, type PasswordSessionData } from "@atcute/password-session";

export interface Env {
	ASSETS: Fetcher;
	BLUESKY_IDENTIFIER: string;
	BLUESKY_APP_PASSWORD: string;
	BLUESKY_SESSION_KV: KVNamespace;
}

const SESSION_KV_KEY = "bluesky_bot_session";
const BLUESKY_SEARCH_HOST = "bsky-search.henry.ink";

const EXTENSION_OAUTH_REDIRECTS: Record<string, string> = {
	"/extension/oauth/callback":
		"https://lbbbgodnfjcndohnhdjkomcckekjpjni.chromiumapp.org/oauth-success",
	"/extension/ff/oauth/callback":
		"https://a041573cc7acb8dfefd50d29e4e96f6fdaa3ce16.extensions.allizom.org/",
};

const HOST_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

function parsePastedSchemePath(url: URL): { protocol: "https:" | "http:"; canonicalPath: string } | null {
	const match = /^\/(https?)(?::|%3a)\/+(.+)$/i.exec(url.pathname);
	if (!match) return null;
	const scheme = match[1].toLowerCase();
	const rawRest = match[2];
	const rawQuery = url.search.startsWith("?") ? url.search.slice(1) : "";
	const candidate = `${scheme}://${rawRest}${rawQuery ? `?${rawQuery}` : ""}`;
	let parsed: URL;
	try {
		parsed = new URL(candidate);
	} catch {
		return null;
	}
	if (
		(parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
		parsed.username ||
		parsed.password ||
		parsed.port ||
		!HOST_PATTERN.test(parsed.hostname)
	) {
		return null;
	}
	const path = parsed.pathname === "/" && !rawRest.endsWith("/") && !rawQuery ? "" : parsed.pathname;
	const base = parsed.protocol === "https:"
		? `/${parsed.host}${path}${rawQuery ? `?${rawQuery}` : ""}`
		: `/http://${parsed.host}${path}${rawQuery ? `?${rawQuery}` : ""}`;
	if (!base.startsWith("/") || base.startsWith("//") || /[\\\r\n]/.test(base)) return null;
	return { protocol: parsed.protocol, canonicalPath: base };
}

const allowedOrigins = [
	"http://127.0.0.1:3003",
	"https://henry.ink",
	"chrome-extension://lbbbgodnfjcndohnhdjkomcckekjpjni",
];

function setCorsHeaders(response: Response, origin: string | null): void {
	if (origin && allowedOrigins.includes(origin)) {
		response.headers.set("Access-Control-Allow-Origin", origin);
	}
	response.headers.set("Access-Control-Allow-Methods", "GET");
	response.headers.set("Access-Control-Allow-Headers", "Content-Type");
}

async function handleBlueskySearch(
	request: Request,
	env: Env,
	ctx: ExecutionContext,
): Promise<Response> {
	const origin = request.headers.get("Origin");
	const cache = typeof caches !== "undefined" ? caches.default : undefined;

	if (request.method !== "GET") {
		const response = new Response("Method Not Allowed", { status: 405 });
		setCorsHeaders(response, origin);
		return response;
	}

	try {
		const url = new URL(request.url).searchParams.get("url");
		if (!url || typeof url !== "string") {
			const response = new Response(
				"Missing or invalid url query parameter",
				{ status: 400 },
			);
			setCorsHeaders(response, origin);
			return response;
		}

		const cacheKey = new Request(
			new URL(
				`/search?url=${encodeURIComponent(url)}`,
				request.url,
			).toString(),
			{
				headers: request.headers,
				method: "GET",
			},
		);

		const cachedResponse = cache ? await cache.match(cacheKey) : undefined;
		if (cachedResponse) {
			const response = new Response(cachedResponse.body, cachedResponse);
			setCorsHeaders(response, origin);
			return response;
		}

		console.log("Cache miss:", url);

		let cached: PasswordSessionData | undefined;
		try {
			const sessionJson = await env.BLUESKY_SESSION_KV.get(SESSION_KV_KEY);
			if (sessionJson) cached = JSON.parse(sessionJson) as PasswordSessionData;
		} catch (kvError: unknown) {
			console.error("Error loading session from KV:", kvError);
		}

		const session = await PasswordSession.login(
			{
				service: "https://bsky.social",
				identifier: env.BLUESKY_IDENTIFIER,
				password: env.BLUESKY_APP_PASSWORD,
			},
			{
				session: cached,
				onUpdate(data) {
					ctx.waitUntil(
						env.BLUESKY_SESSION_KV.put(SESSION_KV_KEY, JSON.stringify(data)).catch(
							(saveError: Error) => console.error("Error saving session to KV:", saveError),
						),
					);
				},
				onDelete() {
					ctx.waitUntil(
						env.BLUESKY_SESSION_KV.delete(SESSION_KV_KEY).catch(
							(deleteError: Error) => console.error("Error deleting session from KV:", deleteError),
						),
					);
				},
			},
		);

		const rpc = new Client({ handler: session });
		const { ok, data } = await rpc.get("app.bsky.feed.searchPosts", {
			params: {
				q: "*",
				url: url as `https://${string}`,
				sort: "top",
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
				ctx.waitUntil(
					env.BLUESKY_SESSION_KV.delete(SESSION_KV_KEY).catch(
						(deleteError: Error) =>
							console.error("Error deleting session from KV:", deleteError),
					),
				);
				const response = new Response(
					"Authentication failed. Check credentials or try again.",
					{ status: 401 },
				);
				setCorsHeaders(response, origin);
				return response;
			}
			const response = new Response(
				`Bluesky API error: ${dataObj.error || "Unknown error"}`,
				{ status: 500 },
			);
			setCorsHeaders(response, origin);
			return response;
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
			const response = new Response(
				"Authentication failed. Check your BLUESKY_IDENTIFIER and BLUESKY_APP_PASSWORD secrets/environment variables.",
				{ status: 401 },
			);
			setCorsHeaders(response, origin);
			return response;
		}
		const response = new Response("Worker error: Failed to perform search.", {
			status: 500,
		});
		setCorsHeaders(response, origin);
		return response;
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
