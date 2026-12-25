import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { BlueskySettings } from "@/src/components/BlueskySettings";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { lastSeenVersion } from "@/src/lib/extension-signals";
import { LoginButton } from "@/src/components/LoginButton";

const row = "flex min-h-10 w-full items-center px-4 text-left text-xs text-[var(--ink-muted)] hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ink-accent)]";

export function SettingsToggle() {
	const isOpen = useSignal(false);
	const menuRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!isOpen.value) return;
		const controller = new AbortController();
		document.addEventListener("mousedown", event => {
			if (!menuRef.current?.contains(event.target as Node)) isOpen.value = false;
		}, { signal: controller.signal });
		return () => controller.abort();
	}, [isOpen.value]);

	return (
		<div
			class="relative"
			ref={menuRef}
			onKeyDown={event => {
				if (event.key !== "Escape" || !isOpen.value) return;
				event.preventDefault();
				event.stopPropagation();
				isOpen.value = false;
				triggerRef.current?.focus();
			}}
		>
			<button
				ref={triggerRef}
				type="button"
				class="reader-icon-button text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
				onClick={() => { isOpen.value = !isOpen.value; }}
				aria-label="Settings"
				title="Settings"
				aria-expanded={isOpen.value}
				aria-controls="settings-menu"
			>
				<ReaderIcon name="settings" />
			</button>
			{isOpen.value && (
				<div id="settings-menu" class="absolute right-0 top-full z-20 max-h-[calc(100dvh-60px)] w-[min(20rem,calc(100vw-8px))] divide-y divide-[var(--ink-rule)] overflow-y-auto rounded-md border border-[var(--ink-rule)] bg-[var(--ink-paper)] text-[var(--ink-text)] shadow-md">
					<div class="px-4 py-1"><LoginButton row /></div>
					<BlueskySettings />
					<div>
						<button type="button" class={row} onClick={() => {
							lastSeenVersion.value = "0.0.0";
							isOpen.value = false;
						}}>Show welcome</button>
						<a href="https://github.com/hzoo/henry.ink" target="_blank" rel="noopener noreferrer" class={row}>Source code</a>
					</div>
				</div>
			)}
		</div>
	);
}
