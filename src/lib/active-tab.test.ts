import { expect, test } from "bun:test";

type Listener = (...args: any[]) => unknown;
const event = () => {
	const listeners: Listener[] = [];
	return { addListener: (listener: Listener) => { listeners.push(listener); }, emit: (...args: unknown[]) => listeners.map(listener => listener(...args)) };
};

test("the panel follows a tab that is still opening and quotes only the active tab", async () => {
	const [onMessage, onActivated, onUpdated] = [event(), event(), event()];
	let pending: { tabId: number; selection: string } | null = null;
	const tabs: Record<number, { id: number; windowId: number; url: string; pendingUrl?: string }> = {
		1: { id: 1, windowId: 7, url: "", pendingUrl: "https://slow.example/post" },
		2: { id: 2, windowId: 7, url: "https://second.example/page" },
	};
	Object.assign(globalThis, {
		window: { matchMedia: () => ({ matches: false }) },
		browser: {
			runtime: { onMessage, sendMessage: async () => pending },
			windows: { getCurrent: async () => ({ id: 7 }) },
			tabs: { onActivated, onUpdated, query: async () => [tabs[1]], get: async (id: number) => tabs[id] },
		},
	});
	const { followActiveTab } = await import("@/src/lib/active-tab");
	const { currentUrl, quotedSelection } = await import("@/src/lib/messaging");
	const select = (id: number, selection: string) =>
		onMessage.emit({ type: "SELECTION", from: "content", data: { selection } }, { tab: tabs[id] }, () => {});

	await followActiveTab();
	expect(currentUrl.value).toBe("https://slow.example/post");
	tabs[1].url = "https://slow.example/moved";
	onUpdated.emit(1, { url: tabs[1].url });
	expect(currentUrl.value).toBe("https://slow.example/moved");

	onActivated.emit({ windowId: 7, tabId: 2 });
	select(2, "before the tab lookup answers");
	expect([currentUrl.value, quotedSelection.value]).toEqual([tabs[2].url, "before the tab lookup answers"]);
	await Bun.sleep(0);
	quotedSelection.value = null;
	select(1, "late quote from the first tab");
	expect([currentUrl.value, quotedSelection.value]).toEqual([tabs[2].url, null]);
	select(2, "quote");
	expect(quotedSelection.value as string | null).toBe("quote");

	for (const [tabId, expected] of [[1, null], [2, "from the menu"]] as const) {
		quotedSelection.value = null;
		pending = { tabId, selection: "from the menu" };
		onMessage.emit({ type: "SELECTION_PENDING", windowId: 7 }, {}, () => {});
		await Bun.sleep(0);
		expect(quotedSelection.value as string | null).toBe(expected);
	}
});
