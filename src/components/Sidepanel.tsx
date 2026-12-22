import { render } from "preact";
import { Sidebar } from "@/src/components/Sidebar";
import { currentUrl, quotedSelection } from "@/src/lib/messaging";
import { showQuotePopupOnSelection } from "@/src/lib/settings";
import { queryClient } from "@/src/lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";

import "@/src/lib/styles.css";

let activeTabId: number | undefined;
let extensionWindowId: number | undefined;

interface ContentScriptSelectionMessage {
	type: "SELECTION";
	from: "content";
	windowId?: number;
	data: { selection: string };
}

async function setupTabListener() {
	try {
		const currentWindow = await browser.windows.getCurrent();
		extensionWindowId = currentWindow.id;

		const [tab] = await browser.tabs.query({
			active: true,
			windowId: extensionWindowId,
		});
		if (tab?.id && tab.url) {
			activeTabId = tab.id;
			currentUrl.value = tab.url;
		}

		browser.tabs.onActivated.addListener(
			async (activeInfo: { windowId: number; tabId: number }) => {
				if (activeInfo.windowId === extensionWindowId) {
					activeTabId = activeInfo.tabId;
					const tab = await browser.tabs.get(activeInfo.tabId);
					if (activeTabId !== activeInfo.tabId) return;
					if (tab.url) {
						currentUrl.value = tab.url;
					} else if (tab.pendingUrl) {
						currentUrl.value = tab.pendingUrl;
					} else {
						currentUrl.value = "";
					}
				}
			},
		);

		browser.tabs.onUpdated.addListener(
			(tabId: number, changeInfo: { url: string }) => {
				if (tabId === activeTabId && changeInfo.url) {
					currentUrl.value = changeInfo.url;
				}
			},
		);

		browser.runtime.onMessage.addListener(
			(message: ContentScriptSelectionMessage, sender: { tab?: { windowId?: number } }) => {
				if (
					message.from === "content" &&
					message.type === "SELECTION" &&
					(sender?.tab?.windowId ?? message.windowId) === extensionWindowId
				) {
					quotedSelection.value = message.data.selection || null;
				}
			},
		);
	} catch (error) {
		console.error("Error setting up tab listener:", error);
	}
}

function App() {
	return (
		<QueryClientProvider client={queryClient}>
			{/* @ts-ignore */}
			<Sidebar />
		</QueryClientProvider>
	);
}

browser.runtime.onMessage.addListener(
	(
		message: {
			type: "PING_SIDEPANEL";
			from: "content";
		},
		sender: { tab?: { windowId?: number } },
		sendResponse: (response?: object) => void,
	) => {
		if (
			message.type === "PING_SIDEPANEL" &&
			extensionWindowId !== undefined &&
			sender?.tab?.windowId === extensionWindowId
		) {
			sendResponse({
				type: "PONG_SIDEPANEL",
				from: "sidepanel",
				showPopup: showQuotePopupOnSelection.value,
			});
			return true;
		}
	},
);

void (async () => {
	try {
		await setupTabListener();
	} catch (error) {
		console.error("Error during initial setup:", error);
	}
	render(<App />, document.getElementById("app")!);
})();
