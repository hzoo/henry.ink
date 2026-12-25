import { createVoices, dress, luminance, scrollerOf, voiceCss, type Reply, type Voice } from '@/henry-ink/reader/voices';

interface Options {
  root: HTMLElement;
  loadReplies: (id: string) => Promise<Reply[]>;
  owned: WeakSet<Node>;
  report: (state: { people: number; away: boolean; visit: () => void }) => void;
}

const FIRST_COMMENTS = 12;
const FIRST_NAMES = 30;
const SHARE = 0.6;
const APART = 'nav, footer, aside, form, button, figure, dialog, [role="contentinfo"], [role="complementary"], [role="navigation"], [id^="comment" i], [class^="comment" i], .comments, .comment-list, #disqus_thread, .related, .sidebar';
const NOT_HOLDERS = 'p, h1, h2, h3, h4, h5, h6, a, b, i, em, strong, span, small, u, s, code, pre, blockquote, ul, ol, li, dl, dt, dd, table, tbody, thead, tfoot, tr, figure';

const css = `${voiceCss}
.voices{padding-top:26px;font-size:15px}
.voices:focus{outline:0}
.voices::before{content:"";display:block;width:56px;height:2px;margin-bottom:16px;background:var(--accent);opacity:.9}
.voice+.voice{margin-top:18px}
.replies .voice+.voice{margin-top:8px}
.shared{margin-top:26px;font-size:13px;line-height:1.5}
.shared>span:first-child{opacity:.65}
.shared a{display:inline-block;padding:6px 0;margin-right:14px;color:var(--accent);text-decoration:none}
.shared>span:first-child{margin-right:14px}
.shared a:hover{text-decoration:underline;text-underline-offset:3px}
`;

interface Ending { holder: HTMLElement; last: ChildNode; column: HTMLElement; tone: string }

const nextElement = (node: Node) => {
  let next = node.nextSibling;
  while (next && next.nodeType !== 1 && !next.textContent?.trim()) next = next.nextSibling;
  return next?.nodeType === 1 ? next as Element : null;
};

function findEnding(root: HTMLElement): Ending | null {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4);
  const weights = new Map<Element, number>();
  const texts: { node: Text; weight: number }[] = [];
  let total = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const length = node.data.trim().length;
    const parent = node.parentElement;
    if (length < 25 || !parent || parent.closest('script, style, noscript, a')) continue;
    const apart = parent.closest(APART);
    if ((apart && apart !== root && root.contains(apart)) || !parent.getClientRects().length) continue;
    texts.push({ node, weight: length });
    total += length;
    for (let element: Element | null = parent; element; element = element === root ? null : element.parentElement) weights.set(element, (weights.get(element) ?? 0) + length);
  }
  if (!total) return null;
  const heaviest = (element: Element) => Array.from(element.children).reduce<Element | null>((best, child) => (weights.get(child) ?? 0) > (best ? weights.get(best)! : 0) ? child : best, null);
  let holder: Element = root;
  for (;;) {
    const child = heaviest(holder);
    const row = /flex/.test(doc.defaultView!.getComputedStyle(holder).display) && !doc.defaultView!.getComputedStyle(holder).flexDirection.startsWith('column');
    if (!child || (weights.get(child)! < total * SHARE && !row)) break;
    holder = child;
  }
  while (holder !== root && holder.matches(NOT_HOLDERS)) holder = holder.parentElement!;
  const inside = texts.filter(({ node }) => holder.contains(node));
  let last: Node = inside.at(-1)!.node;
  while (last.parentNode !== holder) last = last.parentNode!;
  for (let introduced = /[:：]\s*$/.test(last.textContent ?? ''), next = nextElement(last); next; next = nextElement(last)) {
    if (!introduced && !next.matches('p, figure, blockquote')) break;
    if (next.matches(APART) && !next.matches('figure')) break;
    last = next;
    introduced = /[:：]\s*$/.test(next.textContent ?? '');
  }
  const columns = new Map<string, { weight: number; block: HTMLElement }>();
  const tones = new Map<string, number>();
  for (const { node, weight } of inside) {
    const { color } = doc.defaultView!.getComputedStyle(node.parentElement!);
    tones.set(color, (tones.get(color) ?? 0) + weight);
    let block = node.parentElement!;
    while (block !== holder && doc.defaultView!.getComputedStyle(block).display.startsWith('inline')) block = block.parentElement!;
    const { left, width } = block.getBoundingClientRect();
    const key = `${Math.round(left)} ${Math.round(width)}`;
    const column = columns.get(key) ?? { weight: 0, block };
    column.weight += weight;
    columns.set(key, column);
  }
  const column = [...columns.values()].reduce((best, next) => next.weight > best.weight ? next : best).block;
  const [tone] = [...tones].reduce((best, next) => next[1] > best[1] ? next : best);
  return { holder: holder as HTMLElement, last: last as ChildNode, column, tone };
}

const elementAfter = (node: Node): Element | null => {
  for (let at: Node | null = node; at; at = at.parentNode) {
    for (let next = at.nextSibling; next; next = next.nextSibling) if (next.nodeType === 1 && (next as Element).getClientRects().length) return next as Element;
  }
  return null;
};

export function createArticleEnd({ root, loadReplies, owned, report }: Options) {
  const doc = root.ownerDocument;
  const view = doc.defaultView as Window & typeof globalThis;
  const controller = new AbortController();
  const { signal } = controller;
  const scroller = scrollerOf(root);
  const { make, nameOf, fullVoice } = createVoices({ doc, signal, loadReplies, changed: () => {} });
  const host = make('section');
  owned.add(host);
  host.setAttribute('aria-label', 'Responses to this page');
  const style = make('style');
  style.textContent = css;
  const body = make('div', 'voices');
  body.tabIndex = -1;
  host.attachShadow({ mode: 'open' }).append(style, body);
  host.addEventListener('click', event => event.stopPropagation(), { signal });

  let ending: Ending | null = null;
  let shown = '';
  let people = 0;
  let returnTo: number | null = null;

  let frame = 0;
  const sizes = view.ResizeObserver ? new view.ResizeObserver(() => { view.cancelAnimationFrame(frame); frame = view.requestAnimationFrame(fit); }) : undefined;

  const top = () => host.getBoundingClientRect().top - (doc === document ? scroller?.getBoundingClientRect().top ?? 0 : 0);
  const scrollTo = (at: number) => scroller?.scrollTo({ top: at, behavior: 'instant' });
  const tell = () => report({ people, away: returnTo !== null, visit });

  function visit() {
    if (!scroller) return;
    if (returnTo !== null) {
      const back = returnTo;
      returnTo = null;
      scrollTo(back);
    } else {
      returnTo = scroller.scrollTop;
      scrollTo(scroller.scrollTop + top() - 72);
      body.focus({ preventScroll: true });
    }
    tell();
  }

  function fit() {
    if (!ending || !host.isConnected) return;
    const { tone } = ending;
    const dark = luminance(tone) > 0.5;
    const base: Record<string, string> = { clear: 'both', 'box-sizing': 'border-box', 'overflow-anchor': 'none', '--text': tone, '--accent': dark ? '#e3b25e' : '#9a5b13' };
    if (/grid/.test(view.getComputedStyle(ending.holder).display) && ending.last instanceof view.Element) base['grid-column'] = view.getComputedStyle(ending.last).gridColumn;
    const block = ending.column.getBoundingClientRect();
    const box = view.getComputedStyle(ending.column);
    const left = block.left + parseFloat(box.paddingLeft || '0') + parseFloat(box.borderLeftWidth || '0');
    const width = block.width - parseFloat(box.paddingLeft || '0') - parseFloat(box.paddingRight || '0') - parseFloat(box.borderLeftWidth || '0') - parseFloat(box.borderRightWidth || '0');
    base.width = `${Math.max(200, width)}px`;
    const place = (shift: number) => { base.margin = `0 0 40px ${shift}px`; dress(host, base); };
    if (!host.style.length) place(0);
    place(left - host.getBoundingClientRect().left + parseFloat(host.style.marginLeft));
  }

  function fill(comments: Voice[], sharers: Voice[]) {
    body.replaceChildren(...comments.slice(0, FIRST_COMMENTS).map(fullVoice));
    const rest = comments.slice(FIRST_COMMENTS);
    if (rest.length) {
      const more = make('button', 'more', `Show ${rest.length} more`);
      more.addEventListener('click', () => {
        const items = rest.map(fullVoice);
        more.replaceWith(...items);
        items[0].focus({ preventScroll: true });
      }, { signal });
      body.append(more);
    }
    if (!sharers.length) return;
    const shared = make('div', 'shared');
    const links = (list: Voice[]) => list.map(({ author, source, href }) => {
      const link = nameOf(author, source, href);
      link.className = '';
      link.querySelector('svg')?.remove();
      return link;
    });
    shared.append(make('span', '', 'Shared by'), ...links(sharers.slice(0, FIRST_NAMES)));
    const others = sharers.slice(FIRST_NAMES);
    if (others.length) {
      const more = make('button', 'more', `${others.length} more`);
      more.addEventListener('click', () => {
        const items = links(others);
        more.replaceWith(...items);
        items[0].focus({ preventScroll: true });
      }, { signal });
      shared.append(more);
    }
    body.append(shared);
  }

  function update(comments: Voice[], sharers: Voice[]) {
    people = comments.length + sharers.length;
    const key = JSON.stringify([comments, sharers]);
    if (key === shown && (host.isConnected || !people)) { fit(); return; }
    const following = host.isConnected ? elementAfter(host) : null;
    const before = following?.getBoundingClientRect().top;
    if (key !== shown) fill(comments, sharers);
    shown = key;
    if (!people) { host.remove(); sizes?.disconnect(); }
    else if (!host.isConnected) {
      ending = findEnding(root);
      if (!ending) { people = 0; tell(); return; }
      const probe = elementAfter(ending.last);
      const from = probe?.getBoundingClientRect().top;
      host.removeAttribute('style');
      const { last } = ending;
      last.after(host);
      fit();
      hold(probe, from);
      sizes?.observe(root);
    } else { fit(); hold(following, before); }
    tell();
  }

  function hold(element: Element | null, before: number | undefined) {
    if (!element || before === undefined || !scroller || before > 0) return;
    const moved = element.getBoundingClientRect().top - before;
    if (Math.abs(moved) >= 1) scrollTo(scroller.scrollTop + moved);
  }

  doc.addEventListener('scroll', () => {
    if (returnTo === null || top() < view.innerHeight) return;
    returnTo = null;
    tell();
  }, { capture: true, passive: true, signal });

  return {
    update,
    destroy() {
      controller.abort();
      sizes?.disconnect();
      view.cancelAnimationFrame?.(frame);
      host.remove();
    },
  };
}
