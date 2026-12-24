import type { ReadonlySignal, Signal } from "@preact/signals";
import { effect, signal } from "@preact/signals";

const STORAGE_PREFIX = "site-annotations-";

export interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type PersistedSignal<T> = Signal<T> & {
  /** False while this may still be the default rather than the reader's saved choice. */
  known: ReadonlySignal<boolean>;
  /** Applies `change` to the latest stored value, not to this context's copy. Rejects if that value was not saved. */
  update(change: (value: T) => T): Promise<void>;
};

/**
 * Creates a signal that is persisted in the given storage.
 *
 * @template T - The type of the signal value.
 * @param key - The key used to store and retrieve the persisted value.
 * @param initialValue - The initial value of the signal if no persisted value is found.
 * @param storage - Storage to use; defaults to localStorage when available.
 * @returns A signal with a persisted value that updates storage on changes.
 */
const persistSignal = <T>(
  key: string,
  initialValue: T,
  storage?: Storage
): PersistedSignal<T> => {
  const data = signal(initialValue);
  const read = () => {
    try {
      const persistedValue = storage?.getItem(STORAGE_PREFIX + key);
      if (persistedValue) return JSON.parse(persistedValue) as T;
    } catch { /* Preferences still work in memory when storage is unavailable. */ }
  };
  try {
    storage ??= window.localStorage;
  } catch { /* Preferences still work in memory when storage is unavailable. */ }
  data.value = read() ?? initialValue;

  effect(() => {
    const value = data.value;
    try {
      storage?.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch { /* Storage limits must not prevent reading or changing preferences. */ }
  });

  return Object.assign(data, {
    known: signal(true),
    update: async (change: (value: T) => T) => {
      data.value = change(read() ?? data.peek());
    },
  });
};

interface AsyncStorage<T> {
  get(key: string): Promise<{ [key: string]: T }>;
  set(items: { [key: string]: T }): Promise<void>;
  onChanged?: {
    addListener(listener: (changes: Record<string, unknown>) => void): void;
  };
}

let queue: Promise<unknown> = Promise.resolve();

// Extension pages share one origin, so a Web Lock spans every open side panel.
// Insecure web origins have no navigator.locks.
const exclusively = (name: string, task: () => Promise<void>): Promise<void> => {
  if (globalThis.navigator?.locks) return navigator.locks.request(name, task);
  const result = queue.then(task, task);
  queue = result.catch(() => {});
  return result;
};

/**
 * Creates a signal that is persisted in browser storage (local or sync).
 * 
 * @template T - The type of the signal value.
 * @param key - The key used to store and retrieve the persisted value.
 * @param initialValue - The initial value of the signal if no persisted value is found.
 * @param storage - The browser storage to use (browser.storage.local or browser.storage.sync)
 * @returns A signal that writes local changes to storage and follows changes made elsewhere.
 */
export const persistBrowserSignal = <T>(
  key: string,
  initialValue: T,
  storage: AsyncStorage<T>
): PersistedSignal<T> => {
  const data = signal<T>(initialValue);
  const known = signal(false);
  let initialized = false;
  let writes = 0;
  let adopting = false;
  let adopted: T | undefined;

  // Shows a value that storage already holds, without writing it back.
  const adopt = (value: T) => {
    adopting = true;
    adopted = value;
    try {
      data.value = value;
    } finally {
      adopting = false;
    }
  };

  const reload = async () => {
    try {
      const writesBefore = writes;
      const value = (await storage.get(key))?.[key];
      // A read that started before a local write is stale.
      if (writes === writesBefore && value !== undefined) adopt(value);
      known.value = true;
    } catch (error) {
      console.error("Error loading browser signal:", error);
    }
  };

  const save = async (value: T) => {
    try {
      await storage.set({ [key]: value });
    } catch (error) {
      console.error("Error persisting browser signal:", error);
    }
  };

  storage.onChanged?.addListener((changes) => {
    if (key in changes) void reload();
  });
  void reload();

  effect(() => {
    const value = data.value;
    if (!initialized) {
      initialized = true;
      return;
    }
    if (adopting && Object.is(value, adopted)) return;
    writes++;
    known.value = true;
    void save(value);
  });

  return Object.assign(data, {
    known,
    update: (change: (value: T) => T) =>
      exclusively(key, async () => {
        let latest: T;
        try {
          latest = (await storage.get(key))?.[key] ?? initialValue;
        } catch (error) {
          // Writing from a copy that may be stale could erase another panel's change.
          adopt(change(data.peek()));
          throw error;
        }
        const next = change(latest);
        writes++;
        adopt(next);
        known.value = true;
        await storage.set({ [key]: next });
      }),
  });
};

export const signalBrowserLocal = <T>(key: string, initialValue: T): PersistedSignal<T> => {
  if (typeof browser !== 'undefined' && browser.storage?.local) {
    // Use browser.storage.local if available (extension context)
    return persistBrowserSignal(key, initialValue, browser.storage.local);
  }
  // Fallback to localStorage if browser.storage.local is not available (web context)
  // console.warn(`browser.storage.local not available for key '${key}'. Falling back to localStorage.`);
  return persistSignal(key, initialValue);
};

export const signalBrowserSync = <T>(key: string, initialValue: T): PersistedSignal<T> => {
  if (typeof browser !== 'undefined' && browser.storage?.sync) {
    // Use browser.storage.sync if available (extension context)
    return persistBrowserSignal(key, initialValue, browser.storage.sync);
  }
  // Fallback to localStorage if browser.storage.sync is not available (web context)
  // console.warn(`browser.storage.sync not available for key '${key}'. Falling back to localStorage (syncing disabled).`);
  return persistSignal(key, initialValue);
};
