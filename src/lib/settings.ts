import { signal } from "@preact/signals";
import { signalBrowserLocal, signalBrowserSync } from "./signal";

export type DomainStatus = 'a' | 'b';

// Theme signal
export const isDarkMode = signal<boolean>(window.matchMedia('(prefers-color-scheme: dark)').matches);
// Settings signal
export const autoFetchEnabled = signalBrowserSync<boolean>('autoFetchEnabled', true);
export const domainSettings = signalBrowserLocal<{[domain: string]: DomainStatus}>('domainSettings', {});
export const showQuotePopupOnSelection = signalBrowserSync<boolean>('showQuotePopupOnSelection', true);

export function setDomainStatus(domain: string, status: DomainStatus | null): void {
  void domainSettings.update((latest) => {
    const next = { ...latest };
    if (status === null) {
      delete next[domain];
    } else {
      next[domain] = status;
    }
    return next;
  }).catch((error) => {
    console.error("Error saving site setting:", error);
  });
}

// --- Migration Logic ---
async function migrateSettings() {
  if (typeof browser === 'undefined' || !browser.storage?.local) {
    return;
  }

  const oldKey = 'whitelistedDomains';

  try {
    const data = await browser.storage.local.get(oldKey);
    const oldDomains = data[oldKey] as string[] | undefined;

    if (oldDomains && Array.isArray(oldDomains)) {
      await domainSettings.update((latest) => {
        const migrated = { ...latest };
        for (const domain of oldDomains) migrated[domain] ??= 'a';
        return migrated;
      });
      await browser.storage.local.remove(oldKey);
    }
  } catch (error) {
    console.error("Error during settings migration:", error);
  }
}

// Run the migration function on load
void migrateSettings();