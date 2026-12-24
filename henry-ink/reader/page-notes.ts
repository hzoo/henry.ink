import { createProviderLogo } from '@/src/components/ProviderLogo';

export interface Voice {
  id: string;
  range: Range;
  author: string;
  words: string;
  source: string;
  href: string;
  createdAt?: string;
  likes: number;
  replies: number;
}

export interface Reply { author: string; words: string; href: string; replies: Reply[] }

interface Options {
  root: HTMLElement;
  voices: Voice[];
  loadReplies: (id: string) => Promise<Reply[]>;
  owned: WeakSet<Node>;
  openId?: string;
}

interface Spot {
  range: Range;
  voices: Voice[];
  host: HTMLElement;
  mark: HTMLButtonElement;
  note: HTMLElement;
  strokes: SVGSVGElement;
}

interface Place {
  lines: DOMRect[];
  starts: number[];
  left: number;
  right: number;
  margin: boolean;
}

const RULE_GAP = 12;
const PITCH = 3;
const NOTE_WIDTH = 300;
const NOTE_MIN = 210;
const MARGIN_GAP = 40;
const REST_VOICES = 2;
const FIRST_VOICES = 7;
const MAX_NUDGE = 72;

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const olderDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const css = `
*{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible,a:focus-visible,.voice:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
.mark{position:absolute;z-index:1}
.mark::before{content:"";position:absolute;top:var(--pad);bottom:var(--pad);left:var(--rule);width:1px;background:var(--accent);opacity:.55}
.mark.spoken::before{width:2px;opacity:.9}
.mark:hover::before,.mark.near::before{width:3px;opacity:1}
.mark[aria-expanded=true]::before{opacity:0}
svg.strokes{position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none}
.note{position:relative;color:var(--text);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif;text-align:left;overflow-wrap:anywhere;-webkit-text-size-adjust:100%}
.note.margin{position:absolute}
.note.rest{cursor:pointer;font-size:13px}
.note.rest .words{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.note.rest .voice+.voice{margin-top:10px}
.note.under{margin:10px 0 18px;padding:12px 16px 14px;background:var(--band);border-radius:4px}
.who{display:inline-flex;align-items:center;gap:8px;max-width:100%;color:var(--accent);font-size:12.5px;font-weight:500;text-decoration:none}
a.who{min-height:40px;margin:-6px 0}
a.who:hover span{text-decoration:underline;text-underline-offset:3px}
.who svg{flex:none;opacity:.7}
time{margin-left:10px;font-size:11.5px;opacity:.65;white-space:nowrap}
.words{display:block;white-space:pre-line}
.voice+.voice{margin-top:12px}
.more{display:inline-flex;align-items:center;min-height:40px;color:var(--accent);font-size:12.5px}
.more:hover{text-decoration:underline;text-underline-offset:3px}
.rest .more{min-height:0;margin-top:6px}
.replies{margin:2px 0 4px;padding-left:14px;border-left:1px solid var(--accent)}
.replies .voice+.voice{margin-top:8px}
.replies .replies .replies .replies{margin-left:0;padding-left:0;border-left:0}
`;

const luminance = (color: string) => {
  const [r = 0, g = 0, b = 0] = color.match(/[\d.]+/g)?.map(Number) ?? [];
  return (r * 0.3 + g * 0.59 + b * 0.11) / 255;
};

const CONTAINERS = 'p, li, blockquote, pre, h1, h2, h3, h4, h5, h6, td, th, caption';
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'br', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'img', 'ins', 'kbd',
  'label', 'mark', 'picture', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'svg', 'time', 'tt', 'u', 'var', 'wbr']);
const OBSTACLES = 'p, li, h1, h2, h3, h4, h5, h6, img, picture, figure, figcaption, video, iframe, canvas, svg, pre, table, blockquote, button, a, dl, details';
const CONTROLS = 'a, area, button, input, select, textarea, label, summary, video, audio';

function placeHost(host: HTMLElement, range: Range, root: HTMLElement, displayOf: (element: Element) => string) {
  const end = range.endContainer;
  const paragraph = end.parentElement?.closest(CONTAINERS);
  if (paragraph && !paragraph.matches('td, th, caption') && paragraph !== root && root.contains(paragraph)) {
    const link = paragraph.closest('a');
    if (!link && !/flex|grid/.test(displayOf(paragraph))) { paragraph.append(host); return; }
    (link || paragraph).after(host);
    return;
  }
  let node: Node = end.parentElement?.closest('svg') ?? end;
  const link = node.parentElement?.closest('a');
  if (link && root.contains(link)) node = link;
  for (;;) {
    while (node.nodeName !== 'BR') {
      const next = node.nextSibling;
      if (!next) break;
      if (next.nodeType === 1 && !INLINE.has((next as Element).localName)) { (node as ChildNode).after(host); return; }
      node = next;
    }
    const parent = node.parentElement;
    if (node.nodeName === 'BR' || !parent || parent === root || !INLINE.has(parent.localName)) { (node as ChildNode).after(host); return; }
    node = parent;
  }
}

function lineRects(range: Range): DOMRect[] {
  const lines: DOMRect[] = [];
  for (const rect of range.getClientRects?.() ?? []) {
    if (rect.width < 2 || rect.height < 6) continue;
    const last = lines.at(-1);
    if (!last || rect.top >= last.bottom - 6) { lines.push(rect); continue; }
    const left = Math.min(last.left, rect.left);
    const top = Math.min(last.top, rect.top);
    lines[lines.length - 1] = new DOMRect(left, top, Math.max(last.right, rect.right) - left, Math.max(last.bottom, rect.bottom) - top);
  }
  return lines;
}

function gather(voices: Voice[]): { range: Range; voices: Voice[] }[] {
  const sorted = [...voices].sort((a, b) => a.range.compareBoundaryPoints(0, b.range) || b.range.compareBoundaryPoints(2, a.range));
  const groups: { range: Range; voices: Voice[] }[] = [];
  for (const voice of sorted) {
    const last = groups.at(-1);
    if (last && voice.range.compareBoundaryPoints(3, last.range) < 0) {
      if (!last.voices.some(({ id }) => id === voice.id)) last.voices.push(voice);
      if (voice.range.compareBoundaryPoints(2, last.range) > 0) last.range.setEnd(voice.range.endContainer, voice.range.endOffset);
    } else groups.push({ range: voice.range.cloneRange(), voices: [voice] });
  }
  for (const group of groups) group.voices.sort((a, b) => Number(!!b.words) - Number(!!a.words) || b.likes - a.likes);
  return groups;
}

export function drawPageNotes({ root, voices, loadReplies, owned, openId }: Options) {
  const doc = root.ownerDocument;
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const controller = new AbortController();
  const { signal } = controller;
  const anchors = new Map<string, () => HTMLElement | null>();
  const highlights = view?.Highlight ? view.CSS?.highlights : undefined;
  const styleOf = (element: Element) => doc.defaultView!.getComputedStyle(element);
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };

  let opened: { spot: Spot; from: number; to: number } | null = null;
  let near: Spot | null = null;
  const scroller = doc === document ? root.closest<HTMLElement>('[data-reader-scroll]')
    : doc.body.scrollHeight > doc.body.clientHeight + 2 && /auto|scroll/.test(styleOf(doc.body).overflowY) && styleOf(doc.documentElement).overflowY !== 'visible'
      ? doc.body : doc.scrollingElement as HTMLElement | null;

  const rightEdge = () => doc === document && scroller ? scroller.getBoundingClientRect().left + scroller.clientWidth : doc.documentElement.clientWidth;

  const openLink = (event: Event, href: string) => {
    event.preventDefault();
    event.stopPropagation();
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  function nameOf(author: string, source: string, href?: string) {
    const name = make(href ? 'a' : 'span', 'who');
    name.append(make('span', '', author));
    if (href) {
      (name as HTMLAnchorElement).href = href;
      name.setAttribute('aria-label', `${author}, open on ${source} (new tab)`);
      name.addEventListener('click', event => openLink(event, href), { signal });
      const logo = createProviderLogo(doc, source, 11);
      if (logo) name.append(logo);
    }
    return name;
  }

  function wordsOf(text: string) {
    const words = make('span', 'words', text);
    words.dir = 'auto';
    return words;
  }

  function replyList(replies: Reply[]): HTMLElement {
    const list = make('div', 'replies');
    for (const reply of replies) {
      const item = make('div', 'voice');
      item.append(nameOf(reply.author, 'Bluesky', reply.href), wordsOf(reply.words));
      if (reply.replies.length) item.append(replyList(reply.replies));
      list.append(item);
    }
    return list;
  }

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
    if (voice.replies) {
      const label = voice.replies === 1 ? '1 reply' : `${voice.replies} replies`;
      const button = make('button', 'more', label);
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-busy')) return;
        button.setAttribute('aria-busy', 'true');
        button.textContent = 'Loading replies…';
        loadReplies(voice.id).then(replies => {
          if (signal.aborted) return;
          const list = replies.length ? replyList(replies) : make('span', 'words', 'No replies to show.');
          const focused = (button.getRootNode() as ShadowRoot).activeElement === button;
          button.replaceWith(list);
          if (focused) { list.tabIndex = -1; list.focus({ preventScroll: true }); }
          paint();
        }, () => {
          if (signal.aborted) return;
          button.removeAttribute('aria-busy');
          button.textContent = 'Replies could not be loaded. Try again';
          paint();
        });
      }, { signal });
      item.append(button);
    }
    return item;
  }

  function fill(spot: Spot, open: boolean, voiceId?: string) {
    spot.note.replaceChildren();
    spot.note.classList.toggle('rest', !open);
    if (open) {
      const first = Math.max(FIRST_VOICES, spot.voices.findIndex(({ id }) => id === voiceId) + 1);
      spot.note.append(...spot.voices.slice(0, first).map(fullVoice));
      const rest = spot.voices.slice(first);
      if (rest.length) {
        const button = make('button', 'more', `Show ${rest.length} more`);
        button.addEventListener('click', () => {
          const items = rest.map(fullVoice);
          button.replaceWith(...items);
          items[0].focus({ preventScroll: true });
          paint();
        }, { signal });
        spot.note.append(button);
      }
      return;
    }
    const spoken = spot.voices.filter(({ words }) => words);
    for (const voice of spoken.slice(0, REST_VOICES)) {
      const item = make('div', 'voice');
      item.append(nameOf(voice.author, voice.source), wordsOf(voice.words));
      spot.note.append(item);
    }
    const more = spot.voices.length - Math.min(spoken.length, REST_VOICES);
    if (spoken.length && more) spot.note.append(make('span', 'more', `${more} more`));
  }

  const spots = gather(voices).map(({ range, voices: people }): Spot => {
    const host = make('aside');
    owned.add(host);
    host.setAttribute('aria-label', people.length === 1 ? `${people[0].source} note by ${people[0].author}` : `${people.length} notes on this passage`);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = make('style');
    style.textContent = css;
    const mark = make('button', people.some(({ words }) => words) ? 'mark spoken' : 'mark');
    mark.type = 'button';
    mark.setAttribute('aria-expanded', 'false');
    const names = people.slice(0, 3).map(({ author }) => author).join(', ');
    mark.setAttribute('aria-label', people.length > 3 ? `Notes from ${names} and ${people.length - 3} more` : `${people.length === 1 ? 'Note' : 'Notes'} from ${names}`);
    const strokes = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    strokes.classList.add('strokes');
    strokes.setAttribute('aria-hidden', 'true');
    const note = make('div', 'note');
    shadow.append(style, mark, strokes, note);
    const spot: Spot = { range, voices: people, host, mark, note, strokes };
    host.addEventListener('click', event => {
      event.stopPropagation();
      const path = event.composedPath();
      if (path.includes(mark) || (path.includes(note) && opened?.spot !== spot)) toggle(spot);
    }, { signal });
    fill(spot, false);
    for (const { id } of people) if (!anchors.has(id)) anchors.set(id, () => {
      open(spot, id);
      return Array.from(note.querySelectorAll<HTMLElement>('[data-note-id]')).find(element => element.dataset.noteId === id) ?? null;
    });
    return spot;
  });
  for (const spot of spots) placeHost(spot.host, spot.range, root, element => styleOf(element).display);

  function measure(): Map<Spot, Place> {
    const places = new Map<Spot, Place>();
    const width = rightEdge();
    let obstacles: { element: Element; rect: DOMRect }[] | undefined;
    for (const spot of spots) {
      const lines = lineRects(spot.range);
      if (!lines.length) continue;
      let block = spot.range.endContainer.parentElement!;
      while (block !== root && block.parentElement && styleOf(block).display.startsWith('inline')) block = block.parentElement;
      const box = block.getBoundingClientRect();
      const boxStyle = styleOf(block);
      const left = Math.min(box.left + parseFloat(boxStyle.paddingLeft || '0'), ...lines.map(line => line.left));
      const right = Math.max(box.right - parseFloat(boxStyle.paddingRight || '0'), ...lines.map(line => line.right));
      let margin = width - right >= MARGIN_GAP + NOTE_MIN;
      for (let parent: Element | null = block; margin && parent && parent !== root; parent = parent.parentElement) margin = styleOf(parent).overflowX === 'visible';
      if (margin) {
        obstacles ??= Array.from(root.querySelectorAll(OBSTACLES), element => ({ element, rect: element.getBoundingClientRect() })).filter(({ rect }) => rect.width > 8 && rect.height > 8);
        const top = lines[0].top - 4;
        const bottom = Math.max(lines.at(-1)!.bottom, top + 110);
        const far = Math.min(width, right + MARGIN_GAP + NOTE_WIDTH);
        margin = !obstacles.some(({ element, rect }) => rect.right > right + 8 && rect.left < far && rect.bottom > top && rect.top < bottom && !element.contains(block));
      }
      places.set(spot, { lines, starts: spot.voices.map(voice => lineRects(voice.range)[0]?.top ?? lines[0].top), left, right, margin });
    }
    return places;
  }

  function paint() {
    if (signal.aborted || !view) return;
    const width = rightEdge();
    const places = measure();
    for (const spot of spots) {
      const place = places.get(spot);
      const isOpen = opened?.spot === spot;
      const under = isOpen && !!place && !place.margin;
      const tone = styleOf(spot.host.parentElement ?? root).color;
      const dark = luminance(tone) > 0.5;
      spot.host.style.cssText = `all:initial;${under ? 'display:block;position:relative;clear:both;' : 'display:block;position:absolute;width:0;height:0;'}`
        + `--text:${tone};--accent:${dark ? '#e3b25e' : '#9a5b13'};--band:${dark ? 'rgb(255 255 255 / .07)' : 'rgb(0 0 0 / .04)'}`;
      spot.note.className = `note${isOpen ? '' : ' rest'}${place?.margin ? ' margin' : ''}${under ? ' under' : ''}`;
      spot.note.hidden = !place || (!isOpen && (!place.margin || !spot.note.childElementCount));
      spot.note.style.cssText = spot.note.hidden ? 'display:none' : '';
      spot.mark.hidden = !place;
      spot.mark.setAttribute('aria-expanded', String(isOpen));
      spot.strokes.replaceChildren();
    }
    const settled = opened && !places.get(opened.spot)?.margin ? measure() : places;
    let floor = -Infinity;
    const openPlace = opened && settled.get(opened.spot);
    const openTop = openPlace?.margin ? openPlace.lines[0].top : Infinity;
    for (const spot of spots) {
      const place = settled.get(spot);
      if (!place) continue;
      const isOpen = opened?.spot === spot;
      const origin = spot.host.getBoundingClientRect();
      const top = place.lines[0].top;
      const bottom = place.lines.at(-1)!.bottom;
      const rule = place.margin ? place.right + RULE_GAP : Math.max(3, place.left - RULE_GAP);
      const from = place.margin ? place.right + 2 : Math.max(0, place.left - 34);
      const to = place.margin ? place.right + MARGIN_GAP - 6 : Math.max(20, place.left - 2);
      spot.mark.style.cssText = `left:${from - origin.left}px;top:${top - 8 - origin.top}px;width:${to - from}px;height:${bottom - top + 16}px;--pad:10px;--rule:${rule - from}px`;
      const noteLeft = place.right + MARGIN_GAP;
      if (place.margin && !spot.note.hidden) {
        spot.note.style.left = `${noteLeft - origin.left}px`;
        spot.note.style.width = `${Math.min(isOpen ? NOTE_WIDTH + 40 : NOTE_WIDTH, width - noteLeft - 16)}px`;
        const height = spot.note.offsetHeight;
        const nudge = isOpen ? 0 : Math.max(0, floor + 14 - top);
        const blocked = !isOpen && (nudge > MAX_NUDGE || (top < openTop && top + nudge + height > openTop - 8));
        spot.note.style.top = `${top + nudge - origin.top - 1}px`;
        if (blocked) spot.note.style.display = 'none';
        else floor = top + nudge + height;
      }
      if (!isOpen) continue;
      const items = Array.from(spot.note.children).filter(child => (child as HTMLElement).dataset.noteId) as HTMLElement[];
      const reach = place.margin ? noteLeft - 6 : place.left - 2;
      const room = Math.max(1, Math.floor((place.margin ? MARGIN_GAP - 12 : rule - 2) / PITCH));
      items.forEach((item, index) => {
        const lane = Math.min(index, room - 1);
        const x = (place.margin ? noteLeft - 12 : rule) - lane * PITCH + 0.5 - origin.left;
        const y = item.getBoundingClientRect().top + 14 - origin.top;
        const start = Math.min((place.starts[index] ?? top) + 2 - origin.top, y - 4);
        const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', index < room ? `M${x} ${start}V${y - 4}q0 4 4 4H${reach - origin.left}` : `M${x} ${y}H${reach - origin.left}`);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'var(--accent)');
        path.setAttribute('stroke-width', spot.voices[index].words ? '1.5' : '1');
        path.setAttribute('stroke-opacity', spot.voices[index].words ? '.9' : '.55');
        spot.strokes.append(path);
      });
    }
  }

  function tint() {
    if (!highlights || !view) return;
    const strong = [opened?.spot, near].filter(spot => !!spot).map(spot => spot.range);
    highlights.set('henry-notes', new view.Highlight(...spots.filter(spot => spot.voices.some(({ words }) => words)).map(spot => spot.range)));
    const open = new view.Highlight(...strong);
    open.priority = 1;
    highlights.set('henry-notes-open', open);
  }

  const scrollTo = (top: number) => scroller?.scrollTo({ top, behavior: 'instant' });
  const topOf = (spot: Spot) => lineRects(spot.range)[0]?.top ?? 0;

  function close(refocus = false) {
    if (!opened) return;
    const { spot, from, to } = opened;
    const hadFocus = spot.host.shadowRoot?.activeElement;
    const rect = spot.host.getBoundingClientRect();
    const above = rect.height > 0 && rect.bottom <= 0;
    const next = spots[spots.indexOf(spot) + 1];
    const following = next && above ? topOf(next) : 0;
    const height = scroller ? scroller.scrollHeight : 0;
    opened = null;
    fill(spot, false);
    paint();
    tint();
    if (scroller) {
      if (above) scrollTo(scroller.scrollTop + (next ? topOf(next) - following : scroller.scrollHeight - height));
      else if (to !== from && Math.abs(scroller.scrollTop - to) < 4) scrollTo(from);
    }
    if (hadFocus && refocus) spot.mark.focus({ preventScroll: true });
  }

  function open(spot: Spot, voiceId?: string) {
    if (opened?.spot === spot && (!voiceId || Array.from(spot.note.querySelectorAll<HTMLElement>('[data-note-id]')).some(({ dataset }) => dataset.noteId === voiceId))) return;
    close();
    const from = scroller?.scrollTop ?? 0;
    opened = { spot, from, to: from };
    fill(spot, true, voiceId);
    paint();
    tint();
    if (!scroller || !view) return;
    const top = topOf(spot);
    const bottom = spot.note.getBoundingClientRect().bottom;
    const push = Math.min(bottom + 24 - view.innerHeight, top - 72);
    if (push > 0) { scrollTo(from + push); opened.to = scroller.scrollTop; }
  }

  function toggle(spot: Spot) {
    if (opened?.spot === spot) close(true);
    else open(spot);
  }

  const spotAt = (x: number, y: number) => spots.find(spot => lineRects(spot.range).some(line => x >= line.left - 4 && x <= line.right + 4 && y >= line.top - 3 && y <= line.bottom + 3));

  doc.addEventListener('click', event => {
    if (event.composedPath().some(target => owned.has(target as Node))) return;
    const target = event.target as Element | null;
    if (target?.closest?.(CONTROLS) || !doc.getSelection()?.isCollapsed) return;
    const spot = root.contains(target) ? spotAt(event.clientX, event.clientY) : undefined;
    if (spot) toggle(spot);
    else close();
  }, { signal });
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !opened) return;
    event.preventDefault();
    close(true);
  }, { signal });
  if (view?.matchMedia?.('(hover: hover)').matches) root.addEventListener('mousemove', event => {
    const spot = owned.has(event.target as Node) ? spots.find(({ host }) => host === event.target) ?? null : spotAt(event.clientX, event.clientY) ?? null;
    if (spot === near) return;
    near?.mark.classList.remove('near');
    near = spot;
    near?.mark.classList.add('near');
    tint();
  }, { signal });

  let frame = 0;
  const later = () => { if (!view) return; view.cancelAnimationFrame(frame); frame = view.requestAnimationFrame(paint); };
  const sizes = view?.ResizeObserver ? new view.ResizeObserver(later) : undefined;
  sizes?.observe(root);
  void doc.fonts?.ready.then(later);
  doc.addEventListener('load', later, { capture: true, signal });

  paint();
  tint();
  const reopened = openId ? spots.find(spot => spot.voices.some(({ id }) => id === openId)) : undefined;
  if (reopened) open(reopened, openId);

  return {
    anchors,
    openId: () => opened?.spot.voices[0].id,
    destroy() {
      controller.abort();
      sizes?.disconnect();
      view?.cancelAnimationFrame?.(frame);
      for (const { host } of spots) host.remove();
      highlights?.delete('henry-notes');
      highlights?.delete('henry-notes-open');
    },
  };
}
