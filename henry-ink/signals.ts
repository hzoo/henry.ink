import { computed, signal } from "@preact/signals";
import { extractYouTubeVideoId } from "@/henry-ink/embed/youtube";
import { pageResponses } from "@/src/lib/highlights/signals";
import { currentUrl } from "@/src/lib/messaging";

// Content mode types
export type ArticleMode = 'md' | 'archive';
export type ContentMode = ArticleMode | 'embed';

// Content loading state
export type ContentState =
  | { type: 'idle' }
  | { type: 'loading'; mode: ContentMode; message?: string }
  | {
      type: 'success';
      url: string;
      resolvedUrl?: string;
      content: string;
      title?: string;
      mode: ContentMode;
      html?: string;
      css?: string;
      strippedScripts?: boolean;
      htmlAttrs?: any;
      bodyAttrs?: any;
    }
  | { type: 'error'; message: string; mode: ContentMode; retryable: boolean; held?: boolean };

export type ArticleContent = Extract<ContentState, { type: 'success' }>;

export const contentStateSignal = signal<ContentState>({ type: 'idle' });
export const contentRevision = signal(0);

// The reader's choice, with localStorage persistence
const getInitialContentMode = (): ArticleMode => {
  if (typeof window === 'undefined') return 'archive';

  try {
    const stored = localStorage.getItem('content-mode');
    return stored === 'md' ? 'md' : 'archive';
  } catch {
    return 'archive';
  }
};

export const contentModeSignal = signal<ArticleMode>(getInitialContentMode());

if (typeof window !== 'undefined') {
  contentModeSignal.subscribe((value) => {
    try {
      localStorage.setItem('content-mode', value);
    } catch (error) {
      console.warn('Failed to update content mode:', error);
    }
  });
}

export const videoIdSignal = computed(() => extractYouTubeVideoId(currentUrl.value));

// Tab state for sidebar
export type TabType = 'bluesky' | 'arena' | 'notes';
export const activeTabSignal = signal<TabType>('notes');

export function openResponses() {
  activeTabSignal.value = pageResponses.peek()?.tab ?? 'notes';
  window.dispatchEvent(new Event('henry:show-notes'));
}
