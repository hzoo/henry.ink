import { render } from "preact";
import { Sidebar } from "@/src/components/Sidebar";
import { currentUrl, pageUrl, quotedSelection } from "@/src/lib/messaging";
import { showQuotePopupOnSelection } from "@/src/lib/settings";
import { queryClient } from "@/src/lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";

import "@/src/lib/styles.css";

let activeTabId: number | undefined;
let extensionWindowId: number | undefined;

type SidepanelMessage =
	| { type: "SELECTION"; from: "content"; data: { selection: string } }
	| { type: "SELECTION_PENDING"; windowId: number };

const showPage = (url: string) => {
	currentUrl.value = pageUrl(url);
};

// The background holds a context menu selection until this window's panel takes it.
async function takePendingSelection() {
	try {
		const selection: string | null | undefined = await browser.runtime.sendMessage({
			type: "TAKE_SELECTION",
			windowId: extensionWindowId,
		});
		if (selection) quotedSelection.value = selection;
	} catch (error) {
		console.error("Error reading the pending selection:", error);
	}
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
			showPage(tab.url);
		}

		browser.tabs.onActivated.addListener(
			async (activeInfo: { windowId: number; tabId: number }) => {
				if (activeInfo.windowId === extensionWindowId) {
					activeTabId = activeInfo.tabId;
					const tab = await browser.tabs.get(activeInfo.tabId);
					if (activeTabId !== activeInfo.tabId) return;
					showPage(tab.url || tab.pendingUrl || "");
				}
			},
		);

		browser.tabs.onUpdated.addListener(
			(tabId: number, changeInfo: { url: string }) => {
				if (tabId === activeTabId && changeInfo.url) {
					showPage(changeInfo.url);
				}
			},
		);

		browser.runtime.onMessage.addListener(
			(message: SidepanelMessage, sender: { tab?: { windowId?: number } }) => {
				if (message.type === "SELECTION_PENDING") {
					if (message.windowId === extensionWindowId) void takePendingSelection();
				} else if (
					message.type === "SELECTION" &&
					message.from === "content" &&
					sender.tab?.windowId === extensionWindowId
				) {
					quotedSelection.value = message.data.selection || null;
				}
			},
		);
		await takePendingSelection();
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
