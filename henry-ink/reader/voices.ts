import { createProviderLogo } from '@/src/components/ProviderLogo';

export interface Voice {
  id: string;
  author: string;
  words: string;
  source: string;
  href: string;
  createdAt?: string;
  likes: number;
  replies: number;
}

export interface Reply { author: string; words: string; href: string; replies: Reply[] }

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const olderDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export const voiceCss = `
*{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible,a:focus-visible,.voice:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
.who{display:inline-flex;align-items:center;gap:8px;max-width:100%;margin-right:10px;color:var(--accent);font-size:12.5px;font-weight:500;text-decoration:none}
a.who{min-height:40px;margin:-6px 10px -6px 0}
a.who:hover span{text-decoration:underline;text-underline-offset:3px}
.who svg{flex:none;opacity:.7}
time{font-size:11.5px;opacity:.65;white-space:nowrap}
.words{display:block;white-space:pre-line}
.voice+.voice{margin-top:12px}
.more{display:inline-flex;align-items:center;min-height:40px;color:var(--accent);font-size:12.5px}
.more:hover{text-decoration:underline;text-underline-offset:3px}
.replies{margin-top:8px;padding-left:16px;font-size:13px;outline:0}
.replies .voice+.voice{margin-top:8px}
.replies .replies{margin-top:8px}
.replies .replies.straight,.replies .replies .replies .replies{padding-left:0}
.replies .who{min-height:0;margin:-11px 0;padding:11px 0;color:inherit;font-size:12px;opacity:.7}
.replies .who:hover{opacity:1}
.voices{color:var(--text);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif;text-align:left;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}
`;

export const luminance = (color: string) => {
  const [r = 0, g = 0, b = 0] = color.match(/[\d.]+/g)?.map(Number) ?? [];
  return (r * 0.3 + g * 0.59 + b * 0.11) / 255;
};

export function dress(host: HTMLElement, styles: Record<string, string>) {
  host.style.cssText = Object.entries({ all: 'initial', display: 'block', ...styles }).map(([name, value]) => `${name}:${value}!important`).join(';');
}

export function scrollerOf(root: HTMLElement): HTMLElement | null {
  const doc = root.ownerDocument;
  if (doc === document) return root.closest<HTMLElement>('[data-reader-scroll]');
  const overflowOf = (element: HTMLElement) => doc.defaultView!.getComputedStyle(element).overflowY;
  return doc.body.scrollHeight > doc.body.clientHeight + 2 && /auto|scroll/.test(overflowOf(doc.body)) && overflowOf(doc.documentElement) !== 'visible'
    ? doc.body : doc.scrollingElement as HTMLElement | null;
}

export function createVoices({ doc, signal, replies: loaded, loadReplies, changed }: {
  doc: Document; signal: AbortSignal; replies: Map<string, Reply[]>; loadReplies: (id: string) => Promise<Reply[]>; changed: () => void;
}) {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };

  const openLink = (event: Event, href: string) => {
    event.preventDefault();
    event.stopPropagation();
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  function nameOf(author: string, source: string, href?: string, branded = true) {
    const name = make(href ? 'a' : 'span', 'who');
    name.append(make('span', '', author));
    if (href) {
      (name as HTMLAnchorElement).href = href;
      name.setAttribute('aria-label', `${author}, open on ${source} (new tab)`);
      name.addEventListener('click', event => openLink(event, href), { signal });
    }
    const logo = branded && createProviderLogo(doc, source, 11);
    if (logo) name.append(logo);
    return name;
  }

  function wordsOf(text: string) {
    const words = make('span', 'words', text);
    words.dir = 'auto';
    return words;
  }

  function replyList(replies: Reply[]): HTMLElement {
    const list = make('div', replies.length === 1 ? 'replies straight' : 'replies');
    for (const reply of replies) {
      const item = make('div', 'voice');
      item.append(nameOf(reply.author, 'Bluesky', reply.href, false), wordsOf(reply.words));
      if (reply.replies.length) item.append(replyList(reply.replies));
      list.append(item);
    }
    return list;
  }

  const answers = (replies: Reply[]) => replies.length ? replyList(replies) : make('span', 'words', 'No replies to show.');

  function fullVoice(voice: Voice): HTMLElement {
    const item = make('div', 'voice');
    item.dataset.noteId = voice.id;
    item.tabIndex = -1;
    item.append(nameOf(voice.author, voice.source, voice.href));
    const date = new Date(voice.createdAt || '');
    if (Number.isFinite(date.getTime())) {
      const time = make('time', '', (date.getFullYear() === new Date().getFullYear() ? dateFormat : olderDateFormat).format(date));
      time.dateTime = voice.createdAt!;
      time.title = date.toLocaleString();
      item.append(time);
    }
    if (voice.words) item.append(wordsOf(voice.words));
    const known = loaded.get(voice.id);
    if (known) item.append(answers(known));
    else if (voice.replies) {
      const label = voice.replies === 1 ? '1 reply' : `${voice.replies} replies`;
      const button = make('button', 'more', label);
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-busy')) return;
        button.setAttribute('aria-busy', 'true');
        button.textContent = 'Loading replies…';
        loadReplies(voice.id).then(replies => {
          if (signal.aborted) return;
          loaded.set(voice.id, replies);
          const list = answers(replies);
          const focused = (button.getRootNode() as ShadowRoot).activeElement === button;
          button.replaceWith(list);
          if (focused) { list.tabIndex = -1; list.focus({ preventScroll: true }); }
          changed();
        }, () => {
          if (signal.aborted) return;
          button.removeAttribute('aria-busy');
          button.textContent = 'Replies could not be loaded. Try again';
          changed();
        });
      }, { signal });
      item.append(button);
    }
    return item;
  }

  return { make, nameOf, wordsOf, fullVoice };
}
