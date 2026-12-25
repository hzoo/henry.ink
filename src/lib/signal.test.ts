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

const sharedStorage = <T>(initial: Record<string, T> = {}) => {
	const stored = new Map(Object.entries(initial));
	const listeners: Array<(changes: Record<string, unknown>) => void> = [];
	const writes: Array<Record<string, T>> = [];
	return {
		writes,
		read: (key: string) => stored.get(key),
		get: async (key: string) => (stored.has(key) ? { [key]: structuredClone(stored.get(key)!) } : {}),
		set: async (items: Record<string, T>) => {
			writes.push(items);
			for (const [key, value] of Object.entries(items)) stored.set(key, structuredClone(value));
			queueMicrotask(() => { for (const listener of listeners) listener(items); });
		},
		onChanged: { addListener: (listener: (changes: Record<string, unknown>) => void) => { listeners.push(listener); } },
	};
};
const settled = () => new Promise(resolve => setImmediate(resolve));

describe("persistBrowserSignal across side panels", () => {
	test("follows a change made elsewhere without writing it back", async () => {
		const storage = sharedStorage<boolean>();
		const first = persistBrowserSignal("autoFetch", true, storage);
		const second = persistBrowserSignal("autoFetch", true, storage);
		await settled();

		first.value = false;
		await settled();
		expect(second.value).toBe(false);
		expect(storage.writes).toEqual([{ autoFetch: false }]);
	});

	test("keeps both changes when two panels write at once", async () => {
		type Sites = Record<string, string>;
		const storage = sharedStorage<Sites>();
		const first = persistBrowserSignal<Sites>("sites", {}, storage);
		const second = persistBrowserSignal<Sites>("sites", {}, storage);
		await settled();

		await Promise.all([
			first.update(sites => ({ ...sites, "one.example": "b" })),
			second.update(sites => ({ ...sites, "two.example": "b" })),
		]);
		await settled();
		const both = { "one.example": "b", "two.example": "b" };
		expect(storage.read("sites")).toEqual(both);
		expect(first.value).toEqual(both);
		expect(second.value).toEqual(both);
		expect(storage.writes).toHaveLength(2);
	});

	test("applies a change to the stored value, not to a stale copy", async () => {
		type Sites = Record<string, string>;
		const storage = sharedStorage<Sites>({ sites: { "blocked.example": "b" } });
		const stale = persistBrowserSignal<Sites>("sites", {}, { get: storage.get, set: storage.set });

		await stale.update(sites => ({ ...sites, "other.example": "a" }));
		expect(storage.read("sites")).toEqual({ "blocked.example": "b", "other.example": "a" });
	});

	test("does not overwrite stored data that cannot be read", async () => {
		const storage = sharedStorage<number>();
		const sig = persistBrowserSignal("count", 0, { get: () => Promise.reject(new Error("offline")), set: storage.set });
		await expect(sig.update(n => n + 1)).rejects.toThrow("offline");
		expect(sig.value).toBe(1);
		expect(storage.writes).toEqual([]);
	});
});

test("a saved choice is unknown until storage answers, or the reader makes one", async () => {
	const settle = () => new Promise(resolve => setImmediate(resolve));
	let answer!: (value: { auto?: boolean }) => void;
	const slow = persistBrowserSignal("auto", true, {
		get: () => new Promise<{ auto?: boolean }>(resolve => { answer = resolve; }) as Promise<{ [key: string]: boolean }>,
		set: async () => {},
	});
	const automatic: boolean[] = [];
	const dispose = effect(() => { automatic.push(slow.known.value && slow.value); });
	answer({ auto: false });
	await settle();
	expect(slow.known.value).toBe(true);
	expect(automatic).not.toContain(true);
	dispose();

	const broken = persistBrowserSignal("auto", true, { get: () => Promise.reject(new Error("offline")), set: async () => {} });
	await settle();
	expect(broken.known.value).toBe(false);
	broken.value = false;
	expect(broken.known.value).toBe(true);
});
