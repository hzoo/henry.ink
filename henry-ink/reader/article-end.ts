import { createProviderLogo } from '@/src/components/ProviderLogo';
import { dress, luminance, scrollerOf } from '@/henry-ink/reader/voices';

interface Options {
  root: HTMLElement;
  owned: WeakSet<Node>;
  open: () => void;
}

const SHARE = 0.6;
const APART = 'nav, footer, aside, form, button, figure, dialog, [role="contentinfo"], [role="complementary"], [role="navigation"], [id^="comment" i], [class^="comment" i], .comments, .comment-list, #disqus_thread, .related, .sidebar';
const NOT_HOLDERS = 'p, h1, h2, h3, h4, h5, h6, a, b, i, em, strong, span, small, u, s, code, pre, blockquote, ul, ol, li, dl, dt, dd, table, tbody, thead, tfoot, tr, figure';

const css = `
button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;color:var(--accent);font:500 14px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif;-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%}
button:hover span{text-decoration:underline;text-underline-offset:3px}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
svg{flex:none;opacity:.7}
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

export function createArticleEnd({ root, owned, open }: Options) {
  const doc = root.ownerDocument;
  const view = doc.defaultView as Window & typeof globalThis;
  const controller = new AbortController();
  const scroller = scrollerOf(root);
  const host = doc.createElement('div');
  owned.add(host);
  const style = doc.createElement('style');
  style.textContent = css;
  const button = doc.createElement('button');
  button.type = 'button';
  host.attachShadow({ mode: 'open' }).append(style, button);
  host.addEventListener('click', event => {
    event.stopPropagation();
    if (event.composedPath().includes(button)) open();
  }, { signal: controller.signal });

  let ending: Ending | null = null;
  let frame = 0;
  const sizes = view.ResizeObserver ? new view.ResizeObserver(() => { view.cancelAnimationFrame(frame); frame = view.requestAnimationFrame(fit); }) : undefined;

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
    const place = (shift: number) => { base.margin = `16px 0 24px ${shift}px`; dress(host, base); };
    if (!host.style.length) place(0);
    place(left - host.getBoundingClientRect().left + parseFloat(host.style.marginLeft));
  }

  function update(count: number, source: string) {
    if (!count) { host.remove(); sizes?.disconnect(); return; }
    const label = doc.createElement('span');
    label.textContent = `${count} ${count === 1 ? 'response' : 'responses'} on ${source}`;
    button.replaceChildren(label, ...[createProviderLogo(doc, source, 12)].filter(logo => !!logo));
    if (host.isConnected) { fit(); return; }
    ending = findEnding(root);
    if (!ending) return;
    const { last } = ending;
    const following = elementAfter(last);
    const before = following?.getBoundingClientRect().top;
    host.removeAttribute('style');
    last.after(host);
    fit();
    sizes?.observe(root);
    if (!following || before === undefined || !scroller || before > 0) return;
    const moved = following.getBoundingClientRect().top - before;
    if (Math.abs(moved) >= 1) scroller.scrollTo({ top: scroller.scrollTop + moved, behavior: 'instant' });
  }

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
