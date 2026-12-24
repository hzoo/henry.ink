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
