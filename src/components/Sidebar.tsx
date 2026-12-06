import { BlueskyFeed } from "@/src/components/BlueskyFeed";
import { SidebarHeader } from "@/src/components/SidebarHeader";
import { FirstTimePopup } from "@/src/components/FirstTimePopup";
import { QuotePopup } from "@/src/components/QuotePopup";

export function Sidebar() {
	return (
		<div className="flex flex-col h-full min-h-0 relative">
			<SidebarHeader />
			<BlueskyFeed />
			<FirstTimePopup />
			<QuotePopup />
		</div>
	);
}
