import { useComputed, useSignal } from '@preact/signals';
import { currentUrl } from '@/src/lib/messaging';
import { readerNotes, notesRevision, noteSource, noteText } from '@/henry-ink/reader/notes';
import { readerAnchors, showReaderAnchor } from '@/src/lib/highlights/signals';
import { groupNotes } from '@/henry-ink/reader/note-groups';
import type { AnnotationView } from '@/src/lib/annotations/margin';
import { ReaderIcon } from '@/src/components/ReaderIcon';
import { ProviderLogo } from '@/src/components/ProviderLogo';

const authorName = (note: AnnotationView) => note.author.name || note.author.handle || note.author.did;
const countLabel = (count: number, singular: string, plural = `${singular}s`) => `${count} ${count === 1 ? singular : plural}`;
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const olderDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function RecordLink({ note, showAuthor = false }: { note: AnnotationView; showAuthor?: boolean }) {
  const source = noteSource(note);
  const date = new Date(note.createdAt);
  const label = `Open ${source} record by ${authorName(note)}${showAuthor && Number.isFinite(date.getTime()) ? `, ${date.toLocaleString()}` : ''} (new tab)`;
  return <a class={`note-record${showAuthor ? ' note-record-person' : ''}`} aria-label={label} title={label} href={`https://margin.at/annotation/${encodeURIComponent(note.uri)}`} target="_blank" rel="noopener noreferrer">
    {showAuthor && <span>{authorName(note)}</span>}
    {source === 'Margin' || source === 'Semble'
      ? <ProviderLogo provider={source} />
      : <ReaderIcon name="external" />}
  </a>;
}

function Attribution({ note, placementNotes }: { note: AnnotationView; placementNotes?: AnnotationView[] }) {
  const date = new Date(note.createdAt);
  return <div class="note-attribution">
    <span class="min-w-0 break-words font-medium text-[var(--ink-text)]" title={note.author.handle || note.author.did}>{authorName(note)}</span>
    {Number.isFinite(date.getTime()) && <time dateTime={note.createdAt} title={date.toLocaleString()}>{(date.getFullYear() === new Date().getFullYear() ? dateFormat : olderDateFormat).format(date)}</time>}
    {placementNotes && <Placement notes={placementNotes} />}
    <RecordLink note={note} />
  </div>;
}

function Placement({ notes }: { notes: AnnotationView[] }) {
  const placed = notes.find(note => readerAnchors.value?.anchors.has(note.uri));
  if (!readerAnchors.value) return null;
  return placed
    ? <button class="reader-icon-button text-[var(--ink-accent)]" title="Show passage in article" aria-label="Show passage in article" onClick={() => showReaderAnchor(placed.uri)}><ReaderIcon name="arrow" /></button>
    : <span class="text-[11px] text-[var(--ink-muted)]" title="This passage could not be matched in this version of the article.">Unplaced</span>;
}

function SavedNotes({ people }: { people: AnnotationView[][] }) {
  const expanded = useSignal(false);
  return <details class="note-disclosure border-b border-[var(--ink-rule)]" onToggle={event => { expanded.value = event.currentTarget.open; }}>
    <summary class="flex min-h-10 cursor-pointer items-center gap-3 px-4 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)]"><ReaderIcon name="bookmark" /><span>Saved by {countLabel(people.length, 'person', 'people')}</span><ReaderIcon name="chevron" class="note-chevron ml-auto" /></summary>
    {expanded.value && <ul class="saved-people" aria-label="People who saved this page">{people.map(records => <li class="saved-person" key={records[0].author.did}>
      {records.map((note, index) => <RecordLink key={note.uri} note={note} showAuthor={index === 0} />)}
    </li>)}</ul>}
  </details>;
}

function CommentContent({ note }: { note: AnnotationView }) {
  const text = note.body?.kind === 'text' ? note.body.text.trim() || note.description?.trim() || noteText(note) : noteText(note);
  const body = <p class="whitespace-pre-wrap break-words text-[var(--ink-text)] leading-relaxed">{text}</p>;
  if (text.length <= 600 && text.split('\n').length <= 8) return body;
  return <details class="note-comment">
    <summary>
      <span class="note-comment-preview whitespace-pre-wrap break-words text-[var(--ink-text)] leading-relaxed">{text}</span>
      <span class="note-comment-more">Read more</span>
      <span class="note-comment-less">Show less</span>
    </summary>
    {body}
  </details>;
}

export function MarginNotes() {
  const grouped = useComputed(() => {
    const state = readerNotes.value;
    return groupNotes(state.status === 'ready' ? state.items : []);
  });
  const state = readerNotes.value;
  if (!currentUrl.value) return <p class="p-5 text-sm text-[var(--ink-muted)]">Open an article to see notes.</p>;
  if (state.url !== currentUrl.value || state.status === 'loading') return <p class="p-5 text-sm text-[var(--ink-muted)]" role="status">Loading notes…</p>;
  if (state.status === 'idle') return <p class="p-5 text-sm text-[var(--ink-muted)]">Automatic search is off for this page.</p>;
  if (state.status === 'error') return <div class="p-5 text-sm"><p role="alert">Notes couldn’t be loaded.</p><button class="mt-3 underline underline-offset-4" onClick={() => notesRevision.value++}>Try again</button></div>;
  const { comments, commentGroups, highlights, bookmarks, hidden } = grouped.value;
  const highlightedPassages = highlights.length + commentGroups.filter(group => group.highlights.length).length;
  const counts = [comments.length && countLabel(comments.length, 'comment'), highlightedPassages && countLabel(highlightedPassages, 'passage'), bookmarks.length && countLabel(bookmarks.length, 'save')].filter(Boolean);
  return <section class="reader-notes h-full overflow-y-auto" aria-label="Notes discovered through Margin">
    {counts.length > 0 && (
      <div class="flex items-center gap-4 border-b border-[var(--ink-rule)] px-4 py-2 text-xs tabular-nums text-[var(--ink-muted)]" role="group" aria-label={counts.join(', ')}>
        <span class="inline-flex items-center gap-1.5" title={countLabel(comments.length, 'comment')}><ReaderIcon name="comment" /><span aria-hidden="true">{comments.length}</span></span>
        <span class="inline-flex items-center gap-1.5" title={countLabel(highlightedPassages, 'passage')}><ReaderIcon name="highlight" /><span aria-hidden="true">{highlightedPassages}</span></span>
        <span class="inline-flex items-center gap-1.5" title={countLabel(bookmarks.length, 'save')}><ReaderIcon name="bookmark" /><span aria-hidden="true">{bookmarks.length}</span></span>
      </div>
    )}
    {!counts.length && <p class="p-5 text-sm text-[var(--ink-muted)]">No notes found in this lookup.</p>}
    {commentGroups.map(group => <article key={group.key} class="border-b border-[var(--ink-rule)] px-4 pb-3 text-sm">
      {group.exact && <blockquote class="mt-3 mb-1 border-l-2 border-[var(--ink-accent)]/70 pl-3 break-words font-serif italic text-[var(--ink-muted)]">{group.exact}</blockquote>}
      {group.notes.map(note => <div key={note.uri}>
        <Attribution note={note} placementNotes={note.anchor.kind !== 'page' ? [note] : undefined} />
        <CommentContent note={note} />
      </div>)}
      {group.highlights.length > 0 && <div class="note-curation" aria-label="People who highlighted this passage">{group.highlights.map(note => <RecordLink key={note.uri} note={note} showAuthor />)}</div>}
    </article>)}
    {highlights.length > 0 && <section class="border-b border-[var(--ink-rule)] px-4 pt-3 pb-1" aria-label="Highlighted passages">
      <h2 class="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-[var(--ink-muted)]"><ReaderIcon name="highlight" /> Highlights</h2>
      <div class="space-y-2">{highlights.map(group => <article key={group.key}>
        <blockquote class="border-l-2 border-[var(--ink-accent)]/50 pl-3 break-words font-serif text-[15px] leading-relaxed text-[var(--ink-text)]">{group.exact}</blockquote>
        <div>{group.notes.map((note, index) => <Attribution key={note.uri} note={note} placementNotes={index === group.notes.length - 1 ? group.notes : undefined} />)}</div>
      </article>)}</div>
    </section>}
    {bookmarks.length > 0 && <SavedNotes key={state.url} people={bookmarks} />}
    <details class="note-disclosure px-4 text-[11px] text-[var(--ink-muted)]">
      <summary class="flex min-h-10 cursor-pointer items-center gap-2"><ReaderIcon name="info" /><span>Partial lookup via Margin</span><ReaderIcon name="chevron" class="note-chevron ml-auto" /></summary>
      <p class="pb-4 leading-relaxed">Discovery may be incomplete.{hidden > 0 && ` ${hidden} labeled notes hidden.`}{state.skipped > 0 && ` ${state.skipped} unsupported records omitted.`}</p>
    </details>
  </section>;
}
