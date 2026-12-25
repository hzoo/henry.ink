import { clearDrafts } from "./drafts";
import { signal } from "@preact/signals";
import type { Client } from "@atcute/client";
import type { OAuthUserAgent, Session } from "@atcute/oauth-browser-client";
import { useEffect } from "preact/hooks";
import { oauthCallbackParams } from '@/src/lib/oauth-callback';

const isBrowserExtension =
	typeof browser !== "undefined" && !!browser.runtime?.id;

const DID_KEY = "atcute-oauth:did";
const RETURN_URL_KEY = "atcute-oauth:return-url";

function readLocal(key: string): string | null {
	try { return localStorage.getItem(key); } catch { return null; }
}
function writeLocal(key: string, value: string): void {
	try { localStorage.setItem(key, value); } catch {}
}
function removeLocal(key: string): void {
	try { localStorage.removeItem(key); } catch {}
}

interface OAuthRuntime {
	Client: typeof import("@atcute/client").Client;
	OAuthUserAgent: typeof import("@atcute/oauth-browser-client").OAuthUserAgent;
	createAuthorizationUrl: typeof import("@atcute/oauth-browser-client").createAuthorizationUrl;
	finalizeAuthorization: typeof import("@atcute/oauth-browser-client").finalizeAuthorization;
	getSession: typeof import("@atcute/oauth-browser-client").getSession;
	deleteStoredSession: typeof import("@atcute/oauth-browser-client").deleteStoredSession;
	TokenRefreshError: typeof import("@atcute/oauth-browser-client").TokenRefreshError;
}

let oauthRuntimePromise: Promise<OAuthRuntime> | null = null;

// Defer ~47 KB of OAuth + identity-resolver code off the anonymous cold path.
function loadOAuthRuntime(): Promise<OAuthRuntime> {
	if (!oauthRuntimePromise) {
		oauthRuntimePromise = Promise.all([
			import("@atcute/client"),
			import("@atcute/oauth-browser-client"),
			import("@atcute/identity-resolver"),
		]).then(([clientMod, oauthMod, identityMod]) => {
			if (typeof window !== "undefined") {
				oauthMod.configureOAuth({
					metadata: {
						client_id: import.meta.env.VITE_OAUTH_CLIENT_ID,
						redirect_uri: import.meta.env.VITE_OAUTH_REDIRECT_URI,
					},
					identityResolver: new identityMod.LocalActorResolver({
						handleResolver: new identityMod.XrpcHandleResolver({ serviceUrl: "https://public.api.bsky.app" }),
						didDocumentResolver: new identityMod.CompositeDidDocumentResolver({
							methods: {
								plc: new identityMod.PlcDidDocumentResolver(),
								web: new identityMod.WebDidDocumentResolver(),
							},
						}),
					}),
				});
			}
			return {
				Client: clientMod.Client,
				OAuthUserAgent: oauthMod.OAuthUserAgent,
				createAuthorizationUrl: oauthMod.createAuthorizationUrl,
				finalizeAuthorization: oauthMod.finalizeAuthorization,
				getSession: oauthMod.getSession,
				deleteStoredSession: oauthMod.deleteStoredSession,
				TokenRefreshError: oauthMod.TokenRefreshError,
			};
		}).catch(error => {
			oauthRuntimePromise = null;
			throw error;
		});
	}
	return oauthRuntimePromise;
}

export interface AtCuteState {
	agent: OAuthUserAgent;
	rpc: Client;
	session: Session;
}

export const atCuteState = signal<AtCuteState | null>(null);
export const isLoadingSession = signal(true);
const LOGIN_FAILED_KEY = "ink:login-failed";
const takeLoginFailure = () => {
	try {
		const failed = sessionStorage.getItem(LOGIN_FAILED_KEY) !== null;
		if (failed) sessionStorage.removeItem(LOGIN_FAILED_KEY);
		return failed;
	} catch { return false; }
};
export const loginFailed = signal(takeLoginFailure());
// Hold signed-out reads only while a stored login might still come back.
export const awaitingStoredLogin = signal(readLocal(DID_KEY) !== null);
const RESTORE_WAIT_MS = 4_000;

export async function waitForStoredLogin(restore: Promise<unknown>, limit = RESTORE_WAIT_MS): Promise<void> {
	const release = () => { awaitingStoredLogin.value = false; };
	const timer = setTimeout(release, limit);
	try { await restore; }
	finally {
		clearTimeout(timer);
		release();
	}
}

function forgetLogin(did: string): void {
	if (atCuteState.peek()?.session.info.sub === did) atCuteState.value = null;
	if (readLocal(DID_KEY) === did) removeLocal(DID_KEY);
	removeLocal(`bskyUserHandle_${did}`);
	removeLocal(`bskyUserAvatar_${did}`);
}

const APPVIEW = "did:web:api.bsky.app#bsky_appview";

function throughAppView(init: RequestInit): RequestInit {
	const headers = new Headers(init.headers);
	headers.set("atproto-proxy", APPVIEW);
	return { ...init, headers };
}

/** Every login goes through here: one that its server has ended signs out instead of failing each read. */
export function openSession(session: Session, runtime: OAuthRuntime): AtCuteState {
	const agent = new runtime.OAuthUserAgent(session);
	const rpc = new runtime.Client({
		handler: {
			async handle(pathname, init) {
				const token = agent.session.token.access;
				const response = await agent.handle(pathname, pathname.startsWith("/xrpc/app.bsky.") ? throughAppView(init) : init);
				const rejected = response.status === 401 && response.headers.get("www-authenticate")?.includes('error="invalid_token"');
				if (!rejected || agent.session.token.access !== token) return response;
				try { await runtime.getSession(session.info.sub, { staleAccessToken: token }); }
				catch (error) { if (error instanceof runtime.TokenRefreshError) forgetLogin(session.info.sub); }
				return response;
			},
		},
	});
	return { agent, rpc, session };
}

// Another tab or side panel signed out.
if (typeof window !== "undefined") {
	window.addEventListener?.("storage", event => {
		if (event.key === DID_KEY && event.newValue === null && atCuteState.peek()?.session.info.sub === event.oldValue) atCuteState.value = null;
	});
}

export async function restoreSession(did: string, runtime: OAuthRuntime): Promise<AtCuteState | null> {
	try {
		return openSession(await runtime.getSession(did as `did:${string}:${string}`, { allowStale: false }), runtime);
	} catch (error) {
		if (error instanceof runtime.TokenRefreshError) forgetLogin(did);
		else console.error("Session restoration error:", error);
		return null;
	}
}

const storeReturnUrl = (url: string) => {
	try {
		const currentOrigin = window.location.origin;
		const urlObj = new URL(url);
		if (urlObj.origin === currentOrigin) {
			sessionStorage.setItem(RETURN_URL_KEY, url);
		}
	} catch {}
};

const clearReturnUrl = () => {
	try { sessionStorage.removeItem(RETURN_URL_KEY); } catch {}
};

const getReturnUrl = (): string | null => {
	try {
		const returnUrl = sessionStorage.getItem(RETURN_URL_KEY);
		sessionStorage.removeItem(RETURN_URL_KEY);
		if (!returnUrl) return null;
		const currentOrigin = window.location.origin;
		const urlObj = new URL(returnUrl);
		if (urlObj.origin === currentOrigin) {
			return returnUrl;
		}
	} catch {}
	return null;
};

export const useAtCute = () => {
	useEffect(() => {
		let isMounted = true;

		const loadSession = async () => {
			let opened: AtCuteState | null = null;
			const params = oauthCallbackParams(new URL(window.location.href), import.meta.env.VITE_OAUTH_REDIRECT_URI);
			if (params) {
				// Load the runtime before stripping callback params so transient chunk failures remain retryable.
				const runtime = await loadOAuthRuntime();
				try {
					history.replaceState(null, "", location.pathname);
					const { session } = await runtime.finalizeAuthorization(params);
					opened = openSession(session, runtime);
					// Always persist the finalized session DID even if this effect unmounted mid-flight.
					writeLocal(DID_KEY, session.info.sub);
					if (isMounted) atCuteState.value = opened;
				} catch (error) {
					console.error("OAuth finalization error:", error);
					loginFailed.value = true;
				}
				if (isMounted) {
					const returnUrl = getReturnUrl();
					if (returnUrl && returnUrl !== window.location.href) {
						if (loginFailed.peek()) try { sessionStorage.setItem(LOGIN_FAILED_KEY, "1"); } catch {}
						window.location.assign(returnUrl);
						return;
					}
				}
			}
			const persistedDid = opened ? null : readLocal(DID_KEY);
			if (persistedDid) {
				const restored = await restoreSession(persistedDid, await loadOAuthRuntime());
				if (isMounted && restored && readLocal(DID_KEY) === persistedDid) atCuteState.value = restored;
			}
		};

		void waitForStoredLogin(loadSession()).catch(error => {
			console.error("Session restoration error:", error);
		}).finally(() => {
			if (isMounted) isLoadingSession.value = false;
		});

		return () => {
			isMounted = false;
		};
	}, []);
};

export const startLoginProcess = async () => {
	loginFailed.value = false;
	try {
		const runtime = await loadOAuthRuntime();

		if (window.location.pathname !== '/') {
			storeReturnUrl(window.location.href);
		} else {
			clearReturnUrl();
		}

		const authUrl = await runtime.createAuthorizationUrl({
			target: { type: "pds", serviceUrl: "https://bsky.social" },
			scope: import.meta.env.VITE_OAUTH_SCOPE,
		});

		if (isBrowserExtension) {
			const finalRedirectUrl = await browser.identity.launchWebAuthFlow({
				url: authUrl.toString(),
				interactive: true,
			});

			if (!finalRedirectUrl) return;

			const callbackUrlObj = new URL(finalRedirectUrl);
			const params = new URLSearchParams(
				callbackUrlObj.search || callbackUrlObj.hash.slice(1)
			);

			const { session } = await runtime.finalizeAuthorization(params);
			atCuteState.value = openSession(session, runtime);
			writeLocal(DID_KEY, session.info.sub);
			isLoadingSession.value = false;

			const returnUrl = getReturnUrl();
			if (returnUrl && returnUrl !== window.location.href) {
				window.location.assign(returnUrl);
			}
		} else {
			window.location.assign(authUrl.toString());
		}
	} catch (error) {
		console.error("Login error:", error);
		loginFailed.value = true;
	}
};

export const logout = async () => {
	const did = atCuteState.value?.session.info.sub;

	if (did) {
		clearDrafts();
		forgetLogin(did);
		try {
			const runtime = await loadOAuthRuntime();
			runtime.deleteStoredSession(did);
		} catch {}
	}
};
