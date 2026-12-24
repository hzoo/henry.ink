import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Client } from "@atcute/client";
import { TokenRefreshError } from "@atcute/oauth-browser-client";
import { atCuteState, openSession, restoreSession, waitForStoredLogin, awaitingStoredLogin } from "@/src/lib/oauth";

const DID = "did:plc:reader";
const stored = new Map<string, string>();
const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

beforeEach(() => {
	stored.set("atcute-oauth:did", DID);
	Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => { stored.set(key, value); },
		removeItem: (key: string) => { stored.delete(key); },
	} });
});
afterEach(() => {
	stored.clear();
	if (previous) Object.defineProperty(globalThis, "localStorage", previous);
	else delete (globalThis as { localStorage?: unknown }).localStorage;
});

const runtime = (getSession: () => Promise<never>) =>
	({ getSession, TokenRefreshError }) as unknown as Parameters<typeof restoreSession>[1];

test("a temporary restore failure keeps the stored login; an invalid token forgets it", async () => {
	const errors = spyOn(console, "error").mockImplementation(() => {});
	try {
		expect(await restoreSession(DID, runtime(async () => { throw new TypeError("offline"); }))).toBeNull();
		expect(stored.get("atcute-oauth:did")).toBe(DID);
		expect(await restoreSession(DID, runtime(async () => { throw new TokenRefreshError(DID, "session was revoked"); }))).toBeNull();
		expect(stored.has("atcute-oauth:did")).toBe(false);
	} finally { errors.mockRestore(); }
});

test("reads wait for a restore, but not for one that fails or stalls", async () => {
	for (const start of [() => Promise.resolve(), () => Promise.reject(new Error("chunk failed")), () => new Promise<void>(() => {})]) {
		awaitingStoredLogin.value = true;
		void waitForStoredLogin(start(), 5).catch(() => {});
		expect(awaitingStoredLogin.value).toBe(true);
		await Bun.sleep(20);
		expect(awaitingStoredLogin.value).toBe(false);
	}
});

test("a failed restore forgets only the login that failed", async () => {
	const runtimeThatSwitches = runtime(async () => {
		stored.set("atcute-oauth:did", "did:plc:other");
		throw new TokenRefreshError(DID, "session was revoked");
	});
	expect(await restoreSession(DID, runtimeThatSwitches)).toBeNull();
	expect(stored.get("atcute-oauth:did")).toBe("did:plc:other");
});

test("a login its server ended signs out; other failures do not", async () => {
	const session = { info: { sub: DID }, token: { access: "old" } };
	const open = (challenge: string, failure: Error) => {
		class OAuthUserAgent {
			session = session;
			handle = async () => Response.json({ error: "InvalidToken" }, { status: 401, headers: { "www-authenticate": challenge } });
		}
		const state = openSession(session as never, { Client, OAuthUserAgent, TokenRefreshError, getSession: async () => { throw failure; } } as never);
		atCuteState.value = state;
		return state.rpc.get("app.bsky.actor.getProfile", { params: { actor: DID } });
	};
	const revoked = new TokenRefreshError(DID, "session was revoked");
	try {
		await open('DPoP error="invalid_token"', new TypeError("offline"));
		await open('DPoP error="insufficient_scope"', revoked);
		expect(atCuteState.value).not.toBeNull();
		expect(stored.get("atcute-oauth:did")).toBe(DID);
		expect((await open('DPoP error="invalid_token"', revoked)).status).toBe(401);
		expect(atCuteState.value).toBeNull();
		expect(stored.has("atcute-oauth:did")).toBe(false);
	} finally { atCuteState.value = null; }
});

test("sign-in asks for exactly what the app does, and nothing the published metadata leaves out", async () => {
	const { requestedScope } = await import("@/scripts/inject-oauth-plugin");
	const metadata = await import("@/henry-ink/public/oauth-client-metadata.json");
	const declared = metadata.default.scope.split(" ");
	const requested = requestedScope.split(" ");
	expect(requested).not.toContain("transition:generic");
	expect(requested[0]).toBe("atproto");
	expect(requested.every(scope => declared.includes(scope))).toBe(true);

	const source = (await Promise.all([...new Bun.Glob("src/**/*.{ts,tsx}").scanSync(".")]
		.filter(file => !file.includes(".test.") && !file.endsWith("/worker.ts"))
		.map(file => Bun.file(file).text()))).join("\n");
	const reads = new Set([...source.matchAll(/\.get\(\s*"(app\.bsky\.[\w.]+)"/g)].map(match => `rpc:${match[1]}?aud=*`));
	expect(requested.filter(scope => scope.startsWith("rpc:")).toSorted()).toEqual([...reads].toSorted());
	const writes = new Map<string, Set<string>>();
	for (const [, action, collection] of source.matchAll(/"com\.atproto\.repo\.(create|delete)Record"[\s\S]*?collection: "([\w.]+)"/g))
		writes.set(collection, (writes.get(collection) ?? new Set()).add(action));
	expect(requested.filter(scope => scope.startsWith("repo:")).toSorted()).toEqual(
		[...writes].map(([collection, actions]) => `repo:${collection}?${[...actions].toSorted().map(action => `action=${action}`).join("&")}`).toSorted());
});

test("signed-in reads name Bluesky's app view; writes stay on the reader's own server", async () => {
	const sent: [string, string | null][] = [];
	class OAuthUserAgent {
		session = { info: { sub: DID }, token: { access: "token" } };
		handle = async (pathname: string, init: RequestInit) => {
			sent.push([pathname.split("?")[0], new Headers(init.headers).get("atproto-proxy")]);
			return Response.json({});
		};
	}
	const { rpc } = openSession({ info: { sub: DID }, token: { access: "token" } } as never, { Client, OAuthUserAgent, TokenRefreshError } as never);
	await rpc.get("app.bsky.actor.getProfile", { params: { actor: DID } });
	await rpc.post("com.atproto.repo.deleteRecord", { input: { repo: DID, collection: "app.bsky.feed.like", rkey: "like" } });
	expect(sent).toEqual([
		["/xrpc/app.bsky.actor.getProfile", "did:web:api.bsky.app#bsky_appview"],
		["/xrpc/com.atproto.repo.deleteRecord", null],
	]);
});
