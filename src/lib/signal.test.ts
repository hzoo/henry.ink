import { describe, expect, test } from "bun:test";
import { effect } from "@preact/signals";
import { persistBrowserSignal } from "@/src/lib/signal";

describe("persistBrowserSignal", () => {
	test("hydrates without overwriting storage with initialValue on creation", async () => {
		const writes: Array<Record<string, unknown>> = [];
		let resolveGet!: (val: { theme?: string }) => void;
		const storage = {
			get: () => new Promise<{ theme?: string }>(r => { resolveGet = r; }),
			set: async (items: Record<string, string>) => { writes.push(items); },
		};

		const sig = persistBrowserSignal("theme", "light", storage);
		expect(sig.value).toBe("light");
		expect(writes).toEqual([]);

		resolveGet({ theme: "dark" });
		await Promise.resolve();
		await Promise.resolve();
		expect(sig.value).toBe("dark");
		expect(writes).toEqual([]);

		sig.value = "sepia";
		expect(writes).toEqual([{ theme: "sepia" }]);
	});

	test("preserves user changes made before async storage.get resolves", async () => {
		const writes: Array<Record<string, unknown>> = [];
		let resolveGet!: (val: { enabled?: boolean }) => void;
		const storage = {
			get: () => new Promise<{ enabled?: boolean }>(r => { resolveGet = r; }),
			set: async (items: Record<string, boolean>) => { writes.push(items); },
		};

		const sig = persistBrowserSignal("enabled", true, storage);
		sig.value = false;
		expect(writes).toEqual([{ enabled: false }]);

		resolveGet({ enabled: true });
		await Promise.resolve();
		await Promise.resolve();
		expect(sig.value).toBe(false);
		expect(writes).toEqual([{ enabled: false }]);
	});

	test("handles rejected storage.get without overwriting persisted data", async () => {
		const writes: Array<Record<string, unknown>> = [];
		const storage = {
			get: () => Promise.reject(new Error("storage offline")),
			set: async (items: Record<string, string>) => { writes.push(items); },
		};

		const sig = persistBrowserSignal("key", "default", storage);
		await Promise.resolve();
		await Promise.resolve();
		expect(sig.value).toBe("default");
		expect(writes).toEqual([]);
	});

	test("handles synchronously throwing storage.get and persists re-entrant migrations", async () => {
		const throwing = {
			get: () => { throw new Error("sync failure"); },
			set: async () => {},
		};
		expect(() => persistBrowserSignal("k", "fallback", throwing)).not.toThrow();

		const writes: Array<Record<string, unknown>> = [];
		const storage = {
			get: async () => ({ mode: "legacy" }),
			set: async (items: Record<string, string>) => { writes.push(items); },
		};
		const sig = persistBrowserSignal("mode", "default", storage);
		const dispose = effect(() => {
			if (sig.value === "legacy") sig.value = "migrated";
		});
		try {
			await Promise.resolve();
			await Promise.resolve();
			expect(sig.value).toBe("migrated");
			expect(writes).toEqual([{ mode: "migrated" }]);
		} finally {
			dispose();
		}
	});
});
