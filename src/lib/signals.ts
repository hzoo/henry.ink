import { signal } from "@preact/signals";

// Define a type for the error state
export interface ErrorState {
  message: string;
  link?: string;
}

export const cacheTimeAgo = signal<number | null>(null);
