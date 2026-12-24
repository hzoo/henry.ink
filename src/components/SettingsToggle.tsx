import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { BlueskySettings } from "./BlueskySettings";
import { autoFetchEnabled } from "@/src/lib/settings";
import { Icon } from "@/src/components/Icon";
import { lastSeenVersion } from "@/src/lib/extension-signals";
import { LoginButton } from "@/src/components/LoginButton";

export function SettingsToggle() {
	const isOpen = useSignal(false);
	const dropdownRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const toggleDropdown = () => {
		isOpen.value = !isOpen.value;
	};

	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (
				dropdownRef.current &&
				!dropdownRef.current.contains(event.target as Node)
			) {
				isOpen.value = false;
			}
		};

		document.addEventListener("mousedown", handleClickOutside);
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isOpen]);

	return (
		<div
			className="relative"
			ref={dropdownRef}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || !isOpen.value) return;
				event.preventDefault();
				event.stopPropagation();
				isOpen.value = false;
				triggerRef.current?.focus();
			}}
		>
			<button
				ref={triggerRef}
				className="relative inline-flex size-10 items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
				onClick={toggleDropdown}
				aria-label={autoFetchEnabled.value ? "Settings, auto-search on" : "Settings, auto-search off"}
				aria-expanded={isOpen.value}
				aria-controls="settings-menu"
			>
				<div
					className={`absolute top-0.5 right-0.5 w-2 h-2 rounded-full ${
						autoFetchEnabled.value ? "bg-green-500" : "bg-yellow-500"
					} flex items-center justify-center`}
					title={
						autoFetchEnabled.value
							? "Auto-fetch enabled - Posts are automatically loaded"
							: "Auto-fetch disabled - Manual refresh only"
					}
				>
					{autoFetchEnabled.value && (
						<Icon name="circle" className="h-2.5 w-2.5" />
					)}
				</div>
				<Icon name="cog" className="h-4 w-4" />
			</button>

			{isOpen.value && (
				<div id="settings-menu" className="absolute right-0 mt-2 w-80 bg-[var(--ink-paper)] rounded-md z-20 border border-[var(--ink-rule)] shadow-md">
					<div className="px-4 py-3 border-b border-[var(--ink-rule)]">
						<LoginButton />
					</div>

					<div className="bg-[var(--ink-surface)] border-b border-[var(--ink-rule)] py-2 px-4 flex items-center justify-between">
						<h3 className="text-sm font-medium text-[var(--ink-text)]">
							Settings
						</h3>
					</div>
					<BlueskySettings />

					<div className="border-t border-[var(--ink-rule)] divide-y divide-[var(--ink-rule)]">
						<a
							href="https://github.com/hzoo/henry.ink"
							target="_blank"
							rel="noopener noreferrer"
							className="flex items-center justify-between px-4 py-2 hover:bg-[var(--ink-surface)] cursor-pointer"
						>
							<span className="text-sm font-medium text-[var(--ink-text)]">
								Source code
							</span>
							<Icon
								name="github"
								className="h-4 w-4 text-[var(--ink-muted)]"
							/>
						</a>
						<button
							onClick={() => {
								lastSeenVersion.value = "0.0.0";
								isOpen.value = false;
							}}
							className="flex items-center justify-between w-full px-4 py-2 hover:bg-[var(--ink-surface)] cursor-pointer text-left"
						>
							<span className="text-sm font-medium text-[var(--ink-text)]">
								Show welcome
							</span>
						</button>
					</div>
				</div>
			)}
		</div>
	);
}
