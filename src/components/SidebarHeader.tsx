import { SettingsToggle } from "@/src/components/SettingsToggle";
import { cacheTimeAgo, contentSourceUrl } from "@/src/lib/signals";
import { autoFetchEnabled } from "@/src/lib/settings";
import { currentDomain, isAllowed, isBlocked } from "@/src/lib/messaging";
import { getTimeAgo } from "@/src/lib/utils/time";
import { queryClient } from "@/src/lib/queryClient";
import { Icon } from "@/src/components/Icon";
import { atCuteState } from "@/src/lib/oauth";

const handleRefresh = () => {
	if (contentSourceUrl.value) {
		void queryClient.refetchQueries({ queryKey: ["posts", contentSourceUrl.value, atCuteState.peek()?.session.info.sub ?? null], exact: true });
	}
};

export function SidebarHeader() {
	return (
		<div class="sticky top-0 z-10 p-2 bg-white/80 dark:bg-gray-900/80 backdrop-blur border-b border-gray-200 dark:border-gray-800">
			<div class="flex items-center justify-between gap-1">
				<div class="min-w-0 flex-1">
					<div class="flex flex-col items-start p-1">
						{autoFetchEnabled.value ? (
							isBlocked.value ? (
								<div class="flex items-center text-[10px] mt-0.5 gap-1">
									<span class="flex items-center gap-0.5 text-red-600 dark:text-red-400 whitespace-nowrap">
										<Icon name="xMark" className="h-2.5 w-2.5" />
										Blocked
									</span>
									<span class="text-gray-600 dark:text-gray-400 truncate">
										{currentDomain.value}
									</span>
								</div>
							) : isAllowed.value ? (
								<div class="flex items-center text-[10px] mt-0.5 gap-1">
									<button
										onClick={handleRefresh}
										aria-label="Allowed, refresh posts"
										class="inline-flex min-h-6 min-w-6 items-center"
										title="Refresh posts"
									>
										<span class="flex items-center gap-0.5 text-green-700 dark:text-green-400 whitespace-nowrap cursor-pointer">
											<Icon name="arrowPath" className="h-2.5 w-2.5" />
											Allowed
										</span>
									</button>
									<span class="text-gray-600 dark:text-gray-400 truncate">
										{currentDomain.value}
									</span>
									{cacheTimeAgo.value && (
										<span class="text-gray-600 dark:text-gray-400 truncate">
											{getTimeAgo(cacheTimeAgo.value)}
										</span>
									)}
								</div>
							) : (
								<div class="flex items-center text-[10px] mt-0.5">
									<span class="text-gray-600 dark:text-gray-400">
										Default (Not Allowed)
									</span>
								</div>
							)
						) : (
							<div class="flex items-center text-[10px] mt-0.5">
								<span class="text-gray-600 dark:text-gray-400">
									Manual mode
								</span>
							</div>
						)}
					</div>
				</div>
				<div class="flex items-center gap-1 flex-shrink-0">
					<SettingsToggle />
				</div>
			</div>
		</div>
	);
}
