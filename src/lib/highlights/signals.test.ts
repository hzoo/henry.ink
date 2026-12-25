import { expect, test } from "bun:test";
import { readerAnchors, showReaderAnchor } from "@/src/lib/highlights/signals";

test("a jump focuses the note that replaced the one it opened", () => {
	const realWindow = globalThis.window;
	let frame = () => {};
	globalThis.window = { dispatchEvent: () => true, requestAnimationFrame: (run: () => void) => { frame = run; return 1; } } as unknown as Window & typeof globalThis;
	const focused: string[] = [];
	const note = (name: string) => ({ isConnected: true, scrollIntoView: () => {}, focus: () => { focused.push(name); } });
	const first = note("first");
	const anchors = new Map([["id", () => first as unknown as HTMLElement]]);
	try {
		readerAnchors.value = { anchors } as unknown as typeof readerAnchors.value;
		expect(showReaderAnchor("id")).toBe(true);
		first.isConnected = false;
		anchors.set("id", () => note("second") as unknown as HTMLElement);
		frame();
		expect(focused).toEqual(["second"]);
	} finally {
		readerAnchors.value = null;
		globalThis.window = realWindow;
	}
});
