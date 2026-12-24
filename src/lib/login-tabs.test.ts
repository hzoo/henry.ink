import { expect, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";

test("a forged sign-in response keeps the saved login, and signing out reaches other tabs", async () => {
	const dom = new JSDOM('<body><div id="mount"></div></body>', { url: "https://henry.ink/?state=forged&error=access_denied" });
	const { window } = dom;
	Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage,
		sessionStorage: window.sessionStorage, location: window.location, history: window.history });
	Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async (_: string, ...rest: unknown[]) => (rest.at(-1) as (lock: object) => unknown)({}) } });
	process.env.VITE_OAUTH_REDIRECT_URI = "https://henry.ink/";
	process.env.VITE_OAUTH_CLIENT_ID = "https://henry.ink/client.json";
	const errors = spyOn(console, "error").mockImplementation(() => {});
	const did = "did:plc:reader";
	const oauth = await import("@atcute/oauth-browser-client");
	const restore = spyOn(oauth, "getSession").mockResolvedValue({ info: { sub: did }, token: { access: "a" }, dpopKey: {} } as never);
	const agent = spyOn(oauth, "OAuthUserAgent").mockImplementation(function (this: object, session: object) { Object.assign(this, { session }); } as never);
	const { h, render } = await import("preact");
	const { atCuteState, isLoadingSession, useAtCute } = await import("@/src/lib/oauth");
	const mount = window.document.querySelector("#mount")!;
	try {
		window.localStorage.setItem("atcute-oauth:did", did);
		render(h(() => { useAtCute(); return null; }, {}), mount);
		for (let turn = 0; turn < 200 && isLoadingSession.value; turn++) await Bun.sleep(5);
		expect(errors.mock.calls[0]?.[0]).toBe("OAuth finalization error:");
		expect(window.location.search).toBe("");
		expect(window.localStorage.getItem("atcute-oauth:did")).toBe(did);
		expect(atCuteState.value?.session.info.sub).toBe(did);

		const signOutElsewhere = (oldValue: string) =>
			window.dispatchEvent(new window.StorageEvent("storage", { key: "atcute-oauth:did", oldValue, newValue: null }));
		signOutElsewhere("did:plc:someone-else");
		expect(atCuteState.value?.session.info.sub).toBe(did);
		signOutElsewhere(did);
		expect(atCuteState.value).toBeNull();
	} finally {
		render(null, mount);
		for (const spy of [errors, restore, agent]) spy.mockRestore();
	}
});
