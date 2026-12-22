import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { TokenRefreshError } from "@atcute/oauth-browser-client";
import { restoreSession, waitForStoredLogin, awaitingStoredLogin } from "@/src/lib/oauth";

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
