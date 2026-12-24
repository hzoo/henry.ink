import type { AppBskyFeedDefs } from "@atcute/bluesky";

const bots = {
  "hacker news": 1,
  "hackernews": 1,
} as const;

const Filters = {
  NoPins: (post: AppBskyFeedDefs.PostView): boolean => {
    if (post.record && typeof post.record === 'object' && 'text' in post.record) {
      const text = (post.record as { text: string }).text.trim();
      return text === "📌";
    }
    return false;
  },
  MaxTags: (maxTags: number) => (post: AppBskyFeedDefs.PostView): boolean => {
    if (post.record && typeof post.record === 'object' && 'text' in post.record) {
      const text = (post.record as { text: string }).text;
      const tags = text.match(/#\w+/g);
      return tags ? tags.length >= maxTags : false;
    }
    return false;
  },
  BotPost: (post: AppBskyFeedDefs.PostView): boolean => {
    const name = post.author.displayName?.toLowerCase() || "";

    if (post.record && typeof post.record === 'object' && 'text' in post.record) {
      if (name === "hn") {
        const text = (post.record as { text: string }).text;
        if (text.includes("https://news.ycombinator.com/")) {
          return true;
        }
      }
    }

    const botKeys = Object.keys(bots) as (keyof typeof bots)[];
    return botKeys.some(botKey => name.includes(botKey));
  },
};

const hidden = [Filters.NoPins, Filters.MaxTags(3), Filters.BotPost];

/** Posts that say nothing about the page: bots, bare pins and tag lists. */
export const isHiddenPost = (post: AppBskyFeedDefs.PostView): boolean => hidden.some(filter => filter(post));
