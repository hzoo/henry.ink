import { useSignal } from "@preact/signals";
import { useEffect, useId, useRef } from "preact/hooks";
import {
	startLoginProcess,
	logout,
	atCuteState,
	isLoadingSession,
	loginFailed,
} from "@/src/lib/oauth";
import { Avatar } from "@/src/components/Avatar";
import { ProviderLogo } from "@/src/components/ProviderLogo";

const getStorageKey = (did: string) => `bskyUserHandle_${did}`;
const getAvatarStorageKey = (did: string) => `bskyUserAvatar_${did}`;

export function LoginButton({ row = false }: { row?: boolean }) {
	const userHandle = useSignal<string | null>(null);
	const userAvatar = useSignal<string | null>(null);
	const isFetchingProfile = useSignal(false);
	const currentAtCute = atCuteState.value;
	const isDropdownOpen = useSignal(false);
	const accountRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const dropdownId = useId();

	useEffect(() => {
		const controller = new AbortController();
		isDropdownOpen.value = false;
		userHandle.value = null;
		userAvatar.value = null;
		isFetchingProfile.value = false;
		if (!currentAtCute) return;

		const did = currentAtCute.session.info.sub;
		const storageKey = getStorageKey(did);
		const avatarStorageKey = getAvatarStorageKey(did);
		try {
			userHandle.value = localStorage.getItem(storageKey);
			userAvatar.value = localStorage.getItem(avatarStorageKey);
		} catch { /* The profile cache is optional. */ }
		if (userHandle.value) return;

		isFetchingProfile.value = true;
		const fetchProfile = async () => {
			try {
				const { ok, data } = await currentAtCute.rpc.get("app.bsky.actor.getProfile", {
					params: { actor: did }, signal: controller.signal,
				});
				if (controller.signal.aborted || atCuteState.peek() !== currentAtCute) return;
				if (!ok) throw new Error(`Error fetching profile: ${data.error}`);

				userHandle.value = data.handle || null;
				userAvatar.value = data.avatar || null;
				try {
					if (data.handle) localStorage.setItem(storageKey, data.handle);
					else localStorage.removeItem(storageKey);
					if (data.avatar) localStorage.setItem(avatarStorageKey, data.avatar);
					else localStorage.removeItem(avatarStorageKey);
				} catch { /* Keep the fetched profile when storage is unavailable. */ }
			} catch (error) {
				if (controller.signal.aborted || atCuteState.peek() !== currentAtCute) return;
				console.error("Failed to fetch user profile handle:", error);
			} finally {
				if (!controller.signal.aborted && atCuteState.peek() === currentAtCute) isFetchingProfile.value = false;
			}
		};
		void fetchProfile();
		return () => controller.abort();
	}, [currentAtCute]);

	useEffect(() => {
		if (!isDropdownOpen.value) return;
		const controller = new AbortController();
		document.addEventListener("pointerdown", event => {
			if (!accountRef.current?.contains(event.target as Node)) isDropdownOpen.value = false;
		}, { signal: controller.signal });
		return () => controller.abort();
	}, [isDropdownOpen.value]);

	useEffect(() => {
		if (!loginFailed.value) return;
		const controller = new AbortController();
		const dismiss = () => { loginFailed.value = false; };
		document.addEventListener("pointerdown", dismiss, { signal: controller.signal });
		document.addEventListener("keydown", event => { if (event.key === "Escape") dismiss(); }, { signal: controller.signal });
		return () => controller.abort();
	}, [loginFailed.value]);

	const handleSignIn = () => {
		void startLoginProcess();
	};

	const displayName = currentAtCute
		? userHandle.value ||
			(isFetchingProfile.value ? "..." : currentAtCute.session.info.sub)
		: "";

	if (row && currentAtCute) {
		return (
			<div className="flex min-h-10 items-center gap-2 text-xs">
				<Avatar src={userAvatar.value} name={displayName} />
				<span className="min-w-0 flex-1 truncate">{displayName}</span>
				<button type="button" className="ink-action" onClick={() => { void logout(); }}>Sign out</button>
			</div>
		);
	}

	return (
		<div className="relative">
			{currentAtCute ? (
				<div ref={accountRef} className="relative"
					onFocusOut={event => {
						if (!event.currentTarget.contains(event.relatedTarget as Node | null)) isDropdownOpen.value = false;
					}}
					onKeyDown={event => {
						if (event.key !== 'Escape' || !isDropdownOpen.value) return;
						event.preventDefault();
						event.stopPropagation();
						isDropdownOpen.value = false;
						triggerRef.current?.focus();
					}}>
					<button
						ref={triggerRef}
						onClick={() => {
							isDropdownOpen.value = !isDropdownOpen.value;
						}}
						className="flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-full p-1 transition-colors hover:bg-[var(--ink-surface)]"
						aria-label="Account menu"
						aria-expanded={isDropdownOpen.value}
						aria-controls={dropdownId}
					>
						<Avatar src={userAvatar.value} name={displayName} size={24} />
					</button>
					{isDropdownOpen.value && (
						<div id={dropdownId} className="absolute right-0 top-full z-50 mt-1 w-max min-w-[140px] max-w-[min(16rem,calc(100vw-9rem))] rounded-md border border-[var(--ink-rule)] bg-[var(--ink-paper)] py-1 shadow-md">
							<div className="break-all border-b border-[var(--ink-rule)] px-3 py-2 text-xs text-[var(--ink-muted)]">
								{displayName}
							</div>
							<button
								onClick={() => { void logout(); }}
								className="min-h-10 w-full px-3 py-2 text-left text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] transition-colors hover:bg-[var(--ink-surface)]"
							>
								Sign out
							</button>
						</div>
					)}
				</div>
			) : (
				<button
					onClick={handleSignIn}
					className={`${row ? "-ml-2 " : ""}inline-flex min-h-10 items-center justify-center gap-1.5 rounded px-2 text-xs font-medium text-[var(--ink-muted)] transition-colors hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink-accent)] disabled:opacity-50`}
					disabled={isLoadingSession.value}
					aria-label="Sign in with Bluesky"
				>
					<ProviderLogo provider="Bluesky" />
					<span className={row ? "" : "hidden sm:inline"}>{row ? "Sign in with Bluesky" : "Sign in"}</span>
				</button>
			)}
			{loginFailed.value && !currentAtCute && (
				<p role="alert" className={row ? "pb-2 text-xs" : "absolute right-0 top-full z-50 mt-1 w-max rounded-md border border-[var(--ink-rule)] bg-[var(--ink-paper)] px-3 py-2 text-xs shadow-md"}>
					Sign-in failed. Try again.
				</p>
			)}
		</div>
	);
}
