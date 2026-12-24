import { ReaderIcon } from "@/src/components/ReaderIcon";
import { SettingsToggle } from "@/src/components/SettingsToggle";
import { cacheTimeAgo } from "@/src/lib/signals";
import { currentDomain, currentUrl, isBlocked, isSearchableUrl } from "@/src/lib/messaging";
import { getTimeAgo } from "@/src/lib/utils/time";
import { queryClient } from "@/src/lib/queryClient";
import { atCuteState } from "@/src/lib/oauth";

const refresh = () => {
	const query = queryClient.getQueryCache().find({
		queryKey: ["posts", currentUrl.peek(), atCuteState.peek()?.session.info.sub ?? null],
		exact: true,
	});
	void query?.fetch().catch(() => {});
};

export function SidebarHeader() {
	const searched = isSearchableUrl.value && cacheTimeAgo.value;
	return (
		<header class="z-10 flex h-11 shrink-0 items-center border-b border-[var(--ink-rule)] bg-[var(--ink-paper)] pl-4 pr-1">
			<span class="min-w-0 flex-1 truncate font-mono text-xs text-[var(--ink-muted)]">{(isSearchableUrl.value || isBlocked.value) && currentDomain.value}</span>
			{searched && (
				<button type="button" onClick={refresh} class="reader-icon-button text-[var(--ink-muted)] hover:text-[var(--ink-text)]"
					aria-label="Refresh Bluesky discussions" title={`Cached ${getTimeAgo(searched)} — refresh discussions`}>
					<ReaderIcon name="refresh" />
				</button>
			)}
			<SettingsToggle />
		</header>
	);
}
