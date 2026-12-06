import type { Signal } from "@preact/signals";
import { effect, signal } from "@preact/signals";

export const STORAGE_PREFIX = "site-annotations-";

export interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Creates a signal that is persisted in the given storage.
 *
 * @template T - The type of the signal value.
 * @param key - The key used to store and retrieve the persisted value.
 * @param initialValue - The initial value of the signal if no persisted value is found.
 * @param storage - Storage to use; defaults to localStorage when available.
 * @returns A signal with a persisted value that updates storage on changes.
 */
export const persistSignal = <T>(
  key: string,
  initialValue: T,
  storage?: Storage
): Signal<T> => {
  const data = signal(initialValue);
  try {
    storage ??= window.localStorage;
    const persistedValue = storage.getItem(STORAGE_PREFIX + key);
    if (persistedValue) data.value = JSON.parse(persistedValue) as T;
  } catch { /* Preferences still work in memory when storage is unavailable. */ }

  effect(() => {
    const value = data.value;
    try {
      storage?.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    } catch { /* Storage limits must not prevent reading or changing preferences. */ }
  });

  return data;
};

interface AsyncStorage<T> {
  get(key: string): Promise<{ [key: string]: T }>;
  set(items: { [key: string]: T }): Promise<void>;
}

/**
 * Creates a signal that is persisted in browser storage (local or sync).
 * 
 * @template T - The type of the signal value.
 * @param key - The key used to store and retrieve the persisted value.
 * @param initialValue - The initial value of the signal if no persisted value is found.
 * @param storage - The browser storage to use (browser.storage.local or browser.storage.sync)
 * @returns A signal with a persisted value that updates storage on changes.
 */
export const persistBrowserSignal = <T>(
  key: string,
  initialValue: T,
  storage: AsyncStorage<T>
): Signal<T> => {
  const data = signal<T>(initialValue);
  let initialized = false;
  let dirty = false;
  let hydrating = false;
  let hydratedValue: T | undefined;

  try {
    void Promise.resolve(storage.get(key)).then((result) => {
      const persistedValue = result?.[key];
      if (!dirty && persistedValue !== undefined) {
        hydrating = true;
        hydratedValue = persistedValue;
        try {
          data.value = persistedValue;
        } finally {
          hydrating = false;
        }
      }
    }).catch((error) => {
      console.error("Error loading browser signal:", error);
    });
  } catch (error) {
    console.error("Error loading browser signal:", error);
  }

  effect(() => {
    const value = data.value;
    if (!initialized) {
      initialized = true;
      return;
    }
    if (hydrating && Object.is(value, hydratedValue)) return;
    dirty = true;
    try {
      void Promise.resolve(storage.set({ [key]: value })).catch((error) => {
        console.error("Error persisting browser signal:", error);
      });
    } catch (error) {
      console.error("Error persisting browser signal:", error);
    }
  });

  return data;
};

export const signalBrowserLocal = <T>(key: string, initialValue: T): Signal<T> => {
  if (typeof browser !== 'undefined' && browser.storage?.local) {
    // Use browser.storage.local if available (extension context)
    return persistBrowserSignal(key, initialValue, browser.storage.local);
  }
  // Fallback to localStorage if browser.storage.local is not available (web context)
  // console.warn(`browser.storage.local not available for key '${key}'. Falling back to localStorage.`);
  return persistSignal(key, initialValue);
};

export const signalBrowserSync = <T>(key: string, initialValue: T): Signal<T> => {
  if (typeof browser !== 'undefined' && browser.storage?.sync) {
    // Use browser.storage.sync if available (extension context)
    return persistBrowserSignal(key, initialValue, browser.storage.sync);
  }
  // Fallback to localStorage if browser.storage.sync is not available (web context)
  // console.warn(`browser.storage.sync not available for key '${key}'. Falling back to localStorage (syncing disabled).`);
  return persistSignal(key, initialValue);
};
