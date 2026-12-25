import { expect, test } from "bun:test";

test("setting one site keeps a block saved by another side panel", async () => {
	const stored: Record<string, unknown> = {};
	const area = {
		get: async (key: string) => structuredClone(key in stored ? { [key]: stored[key] } : {}),
		set: async (items: Record<string, unknown>) => { Object.assign(stored, structuredClone(items)); },
		remove: async (key: string) => { delete stored[key]; },
	};
	stored.whitelistedDomains = ["old.example"];
	Object.assign(globalThis, {
		window: { matchMedia: () => ({ matches: false }) },
		browser: { storage: { local: area, sync: area } },
	});
	const { setDomainStatus } = await import("./settings");
	await new Promise(resolve => setImmediate(resolve));

	stored.domainSettings = { ...(stored.domainSettings as object), "other-panel.example": "b" };
	setDomainStatus("here.example", "b");
	await new Promise(resolve => setImmediate(resolve));

	expect(stored.domainSettings).toEqual({ "old.example": "a", "other-panel.example": "b", "here.example": "b" });
	expect(stored.whitelistedDomains).toBeUndefined();
});
