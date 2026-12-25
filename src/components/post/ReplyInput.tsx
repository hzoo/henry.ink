import { useComputed, useSignal } from "@preact/signals";
import type { h } from "preact";
import { findDraft, saveDraft } from "@/src/lib/drafts";
import { useId, useLayoutEffect, useRef } from "preact/hooks";

const MAX_CHARS = 300;
const MAX_BYTES = 3000;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const textEncoder = new TextEncoder();

interface ReplyInputProps {
  postUri: string;
  onCancel: () => void;
  onSubmit: (text: string) => Promise<void>;
  isSubmitting: boolean;
  submitError: string | null;
  onClearError: () => void;
}

export function ReplyInput({ postUri, onCancel, onSubmit, isSubmitting, submitError, onClearError }: ReplyInputProps) {
  const replyText = useSignal(findDraft(postUri, null)?.text ?? "");
  const remainingChars = useComputed(() => MAX_CHARS - Array.from(graphemes.segment(replyText.value)).length);
  const remainingBytes = useComputed(() => MAX_BYTES - textEncoder.encode(replyText.value).length);
  const overLimit = remainingChars.value < 0 || remainingBytes.value < 0;
  const limitId = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { editor.current?.focus(); }, []);

  const handleSubmit = async () => {
    if (!replyText.value.trim() || isSubmitting || remainingChars.value < 0 || remainingBytes.value < 0) return;

    try {
      await onSubmit(replyText.value);
    } catch { /* The caller displays the submission error. */ }
  };

  const handleKeyDown = (e: h.JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      void handleSubmit();
    }
  };

  return (
    <div className="mt-1 mb-3" onKeyDown={event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (!isSubmitting) onCancel();
    }}>
      <textarea
        ref={editor}
        aria-label="Your reply"
        aria-invalid={overLimit || !!submitError || undefined}
        aria-describedby={limitId}
        value={replyText.value}
        onInput={(e) => {
           replyText.value = (e.target as HTMLTextAreaElement).value;
           saveDraft(postUri, null, replyText.value);
           onClearError();
        }}
        onKeyDown={handleKeyDown}
        placeholder="Write a reply…"
        className={`w-full p-2 border rounded-md bg-[var(--ink-paper)] text-sm text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)] ${submitError ? 'border-[var(--ink-danger)]' : 'border-[var(--ink-rule)]'}`}
        rows={3}
        maxLength={MAX_BYTES}
        onClick={(e) => e.stopPropagation()}
        disabled={isSubmitting}
      />
      {submitError && (
          <p role="alert" className="text-[var(--ink-danger)] text-xs mt-1">{submitError}</p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-4 mt-1">
        <span id={limitId} className={`mr-auto min-w-0 text-xs ${overLimit ? 'text-[var(--ink-danger)]' : 'text-[var(--ink-muted)]'}`}>
          {remainingBytes.value < 0 ? `${-remainingBytes.value} ${remainingBytes.value === -1 ? 'byte' : 'bytes'} over limit`
            : remainingChars.value < 0 ? `${-remainingChars.value} ${remainingChars.value === -1 ? 'character' : 'characters'} over limit`
            : `${remainingChars.value} ${remainingChars.value === 1 ? 'character' : 'characters'} left`}
        </span>
        <button type="button" class="ink-action" disabled={isSubmitting} onClick={onCancel}>Close</button>
        <button type="button" class="ink-button" disabled={isSubmitting || !replyText.value.trim() || overLimit} onClick={() => { void handleSubmit(); }}>
          {isSubmitting ? "Sending…" : "Reply"}
        </button>
      </div>
    </div>
  );
}
