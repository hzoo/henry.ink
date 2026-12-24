export interface Passage { start: number; end: number }

export interface QuotingPost {
  text: string;
  /** Text its author set apart as a quotation. */
  marked: string[];
  /** Names of the article: repeating one is not quoting it. */
  titles: string[];
  /** Text a link card supplies, which posts often repeat without choosing it. */
  blurbs: string[];
}

interface Word { key: string; start: number; end: number; weight: number }

const UNMARKED_WEIGHT = 8;
const MARKED_WEIGHT = 4;
const EDIT_GAP = 3;
const TITLE_SHARE = 0.75;
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}\p{M}'’\u00AD\u200B-\u200D\u2060])+/gu;
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const SET_APART = /[“"„«❝]([^“”"„«»❝❞]{10,})[”“"»❞]/g;
const ADDRESS = /https?:\/\/\S+|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/\S*/gi;

function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  for (const match of text.matchAll(WORD)) {
    const key = match[0].normalize('NFKC').toLowerCase().replace(/['’\u00AD\u200B-\u200D\u2060]/g, '');
    if (key) words.push({ key, start: match.index, end: match.index + match[0].length, weight: UNSPACED.test(key) ? 0.5 : 1 });
  }
  return words;
}

const weigh = (words: Word[]) => words.reduce((sum, word) => sum + word.weight, 0);

function positionsOf(words: Word[]): Map<string, number[]> {
  const positions = new Map<string, number[]>();
  words.forEach(({ key }, at) => {
    const known = positions.get(key);
    if (known) known.push(at);
    else positions.set(key, [at]);
  });
  return positions;
}

function longestRun(words: Word[], from: number, article: Word[], positions: Map<string, number[]>) {
  let at = -1;
  let length = 0;
  let repeated = false;
  for (const position of positions.get(words[from].key) ?? []) {
    let run = 1;
    while (from + run < words.length && position + run < article.length && words[from + run].key === article[position + run].key) run++;
    if (run === length) repeated = true;
    else if (run > length) { at = position; length = run; repeated = false; }
  }
  return { at, length, repeated };
}

/** Words of `words` that repeat a stretch of any of `sources`. */
function repeatedWords(words: Word[], sources: string[]): Set<Word> {
  const repeated = new Set<Word>();
  for (const source of sources) {
    const sourceWords = wordsOf(source);
    const positions = positionsOf(sourceWords);
    for (let from = 0; from < words.length;) {
      const { length } = longestRun(words, from, sourceWords, positions);
      const run = words.slice(from, from + length);
      if (length && (length === sourceWords.length || weigh(run) >= MARKED_WEIGHT)) for (const word of run) repeated.add(word);
      from += length || 1;
    }
  }
  return repeated;
}

/** Finds the article text a post quotes, by its words: punctuation, case and small edits do not matter; ambiguity refuses. */
export function indexPassages(text: string): (post: QuotingPost) => Passage[] {
  const article = wordsOf(text);
  const positions = positionsOf(article);

  const quoted = (words: Word[], named: Set<Word>, supplied: Set<Word>) => {
    const runs: { from: number; at: number; length: number }[] = [];
    for (let from = 0; from < words.length;) {
      const { at, length, repeated } = longestRun(words, from, article, positions);
      if (!length || weigh(words.slice(from, from + length).filter(word => !named.has(word) && !supplied.has(word))) < UNMARKED_WEIGHT) { from++; continue; }
      let first = 0;
      let last = length;
      while (named.has(words[from + first])) first++;
      while (named.has(words[from + last - 1])) last--;
      if (!repeated) runs.push({ from: from + first, at: at + first, length: last - first });
      from += length;
    }
    return runs;
  };

  return ({ text: postText, marked, titles, blurbs }) => {
    const found: { at: number; length: number }[] = [];
    const prose = postText.replace(ADDRESS, match => ' '.repeat(match.length));
    const words = wordsOf(prose);
    let previous: { from: number; at: number; length: number } | undefined;
    for (const run of quoted(words, repeatedWords(words, titles), repeatedWords(words, blurbs))) {
      const gap = previous ? run.at - (previous.at + previous.length) : -1;
      const postGap = previous ? run.from - (previous.from + previous.length) : -1;
      if (previous && gap >= 0 && gap <= EDIT_GAP && postGap <= EDIT_GAP) {
        previous.length = run.at + run.length - previous.at;
        found[found.length - 1].length = previous.length;
        previous.from = run.from + run.length - previous.length;
      } else {
        found.push({ at: run.at, length: run.length });
        previous = run;
      }
    }
    const titleWords = titles.map(title => new Set(wordsOf(title).map(word => word.key)));
    const setApart = [...prose.matchAll(SET_APART)].map(match => match[1]).filter(quote => weigh(wordsOf(quote)) >= MARKED_WEIGHT);
    for (const quote of [...marked, ...setApart]) {
      const quoteWords = wordsOf(quote);
      if (!quoteWords.length) continue;
      const { at, length, repeated } = longestRun(quoteWords, 0, article, positions);
      const namesArticle = titleWords.some(title => quoteWords.filter(word => title.has(word.key)).length >= length * TITLE_SHARE);
      if (length !== quoteWords.length || repeated || namesArticle) continue;
      if (!found.some(run => at < run.at + run.length && run.at < at + length)) found.push({ at, length });
    }
    return found.sort((a, b) => a.at - b.at).map(({ at, length }) => ({ start: article[at].start, end: article[at + length - 1].end }));
  };
}
