export default defineBackground({
	main() {
		try {
			if (
				browser.sidePanel &&
				typeof browser.sidePanel.setPanelBehavior === "function"
			) {
				browser.sidePanel
					.setPanelBehavior({ openPanelOnActionClick: true })
					.catch(console.error);
			}
		} catch (err) {
			console.warn("Could not set side panel behavior:", err);
		}

		// Firefox forgets the menus of a persistent background page on restart.
		if (import.meta.env.FIREFOX) void setupContextMenus();
		else browser.runtime.onInstalled.addListener(() => void setupContextMenus());

		// Context menu selections by window, until that window's side panel takes them.
		const pending = new Map<number, { tabId?: number; selection: string }>();

		browser.contextMenus.onClicked.addListener((info, tab) => {
			const windowId = tab?.windowId;
			if (info.menuItemId !== CONTEXT_MENU_ID_SELECTION || !info.selectionText || windowId === undefined) return;
			pending.set(windowId, { tabId: tab?.id, selection: info.selectionText });
			// Opening must happen before any await, while the click still counts as a user gesture.
			const opened: Promise<void> = import.meta.env.FIREFOX
				? firefoxSidebar().open()
				: browser.sidePanel.open({ windowId });
			opened.catch((error) => {
				pending.delete(windowId);
				console.error("Could not open the side panel:", error);
			});
			// Reaches a panel that is already open; a new one asks when it starts.
			browser.runtime.sendMessage({ type: "SELECTION_PENDING", windowId }).catch(() => {});
		});

		browser.runtime.onMessage.addListener(
			(message: { type: string; windowId?: number }, _sender, sendResponse) => {
				if (message.type !== "TAKE_SELECTION" || message.windowId === undefined) return;
				sendResponse(pending.get(message.windowId) ?? null);
				pending.delete(message.windowId);
			},
		);
	},
});

const CONTEXT_MENU_ID_SELECTION = "extension-annotation-selection";

// Firefox-only, so absent from the Chrome-shaped browser types.
const firefoxSidebar = () =>
	(browser as unknown as { sidebarAction: { open(): Promise<void> } }).sidebarAction;

async function setupContextMenus() {
	await browser.contextMenus.removeAll();
	browser.contextMenus.create({
		id: CONTEXT_MENU_ID_SELECTION,
		title: "Create Bluesky Annotation",
		contexts: ["selection"],
		documentUrlPatterns: ["http://*/*", "https://*/*"],
	});
}
