import { signal } from "@preact/signals";

// Content mode types
export type ContentMode = 'md' | 'archive' | 'live' | 'embed';

export type EmbedProviderId = 'youtube';

export interface EmbedBase {
  provider: EmbedProviderId;
  originalUrl: string;
  title?: string;
}

export interface YouTubeEmbed extends EmbedBase {
  provider: 'youtube';
  videoId: string;
}

export type EmbedContent = YouTubeEmbed;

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
      frameable?: boolean;
      hasCanvas?: boolean;
      htmlAttrs?: any;
      bodyAttrs?: any;
      embed?: EmbedContent;
    }
  | { type: 'error'; message: string; mode: ContentMode };

export type ArticleContent = Extract<ContentState, { type: 'success' }>;

export const contentStateSignal = signal<ContentState>({ type: 'idle' });
export const contentRevision = signal(0);

// Content mode signal with localStorage persistence (only archive/md persist across pages)
const getInitialContentMode = (): ContentMode => {
  if (typeof window === 'undefined') return 'archive';

  try {
    const stored = localStorage.getItem('content-mode');
    return stored === 'md' ? 'md' : 'archive';
  } catch {
    return 'archive';
  }
};

export const contentModeSignal = signal<ContentMode>(getInitialContentMode());

if (typeof window !== 'undefined') {
  contentModeSignal.subscribe((value) => {
    if (value !== 'archive' && value !== 'md') return;
    try {
      localStorage.setItem('content-mode', value);
    } catch (error) {
      console.warn('Failed to update content mode:', error);
    }
  });
}

// Tab state for sidebar
export type TabType = 'bluesky' | 'arena' | 'notes';
export const activeTabSignal = signal<TabType>('notes');
