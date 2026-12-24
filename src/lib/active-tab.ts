import { currentUrl, pageUrl, quotedSelection } from "@/src/lib/messaging";
import { showQuotePopupOnSelection } from "@/src/lib/settings";

interface Tab { id?: number; url?: string; pendingUrl?: string }
type Sender = { tab?: Tab & { windowId?: number } };
type PanelMessage =
	| { type: "SELECTION"; from: "content"; data: { selection: string } }
	| { type: "SELECTION_PENDING"; windowId: number }
	| { type: "PING_SIDEPANEL"; from: "content" };

/** Keeps the panel on its window's active tab, and takes quotes from that tab only. */
export async function followActiveTab(): Promise<void> {
	let activeTabId: number | undefined;
	let windowId: number | undefined;

	const showTab = (tab: Tab | undefined) => {
		currentUrl.value = pageUrl(tab?.url || tab?.pendingUrl || "");
	};

	// The background holds a context menu selection until this window's panel takes it.
	const takePendingSelection = async () => {
		try {
			const taken: { tabId?: number; selection: string } | null | undefined = await browser.runtime.sendMessage({ type: "TAKE_SELECTION", windowId });
			if (taken && taken.tabId === activeTabId) quotedSelection.value = taken.selection;
		} catch (error) {
			console.error("Error reading the pending selection:", error);
		}
	};

	browser.runtime.onMessage.addListener(
		(message: PanelMessage, sender: Sender, sendResponse: (response?: object) => void) => {
			if (windowId === undefined) return;
			if (message.type === "SELECTION_PENDING") {
				if (message.windowId === windowId) void takePendingSelection();
			} else if (sender.tab?.windowId !== windowId) {
				return;
			} else if (message.type === "PING_SIDEPANEL") {
				sendResponse({ type: "PONG_SIDEPANEL", from: "sidepanel", showPopup: showQuotePopupOnSelection.value });
				return true;
			} else if (message.type === "SELECTION" && sender.tab.id === activeTabId) {
				showTab(sender.tab);
				quotedSelection.value = message.data.selection || null;
			}
		},
	);

	try {
		windowId = (await browser.windows.getCurrent()).id;
		const [tab]: Tab[] = await browser.tabs.query({ active: true, windowId });
		activeTabId = tab?.id;
		showTab(tab);

		browser.tabs.onActivated.addListener(async (active: { windowId: number; tabId: number }) => {
			if (active.windowId !== windowId) return;
			activeTabId = active.tabId;
			const tab: Tab = await browser.tabs.get(active.tabId);
			if (activeTabId === active.tabId) showTab(tab);
		});
		browser.tabs.onUpdated.addListener((tabId: number, change: { url?: string }) => {
			if (tabId === activeTabId && change.url) showTab(change);
		});
		await takePendingSelection();
	} catch (error) {
		console.error("Error setting up tab listener:", error);
	}
}
