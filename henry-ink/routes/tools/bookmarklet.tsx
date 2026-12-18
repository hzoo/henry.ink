import { useSignal } from "@preact/signals";

export default function Bookmarklet() {
	const copyState = useSignal<"idle" | "copied" | "failed">("idle");
	const bookmarkletCode = "javascript:location.href='https://henry.ink/'+location.href";

	const copyBookmarklet = async () => {
		try {
			await navigator.clipboard.writeText(bookmarkletCode);
			copyState.value = "copied";
		} catch (error) {
			console.error("Failed to copy:", error);
			copyState.value = "failed";
		}
		setTimeout(() => (copyState.value = "idle"), 2000);
	};

	return (
		<div className="min-h-screen bg-[var(--ink-paper)] text-[var(--ink-text)]">
			<div className="mx-auto max-w-[38rem] px-5 py-12">
				<a
					href="/"
					className="font-serif text-sm text-[var(--ink-muted)] hover:text-[var(--ink-text)] hover:underline underline-offset-4"
				>
					← henry.ink
				</a>
				<h1 className="mt-6 font-serif text-3xl font-normal tracking-tight">
					Bookmarklet
				</h1>
				<p className="mt-1.5 text-sm text-[var(--ink-muted)]">
					Open the current page in henry.ink with one click.
				</p>

				<section className="mt-8 border-t border-[var(--ink-rule)] pt-6">
					<p className="mb-4 text-sm text-[var(--ink-muted)]">
						Drag this link to your bookmarks bar:
					</p>
					<a
						href={bookmarkletCode}
						className="inline-flex cursor-move items-center rounded-md bg-[var(--ink-text)] px-4 py-2.5 font-mono text-xs font-medium text-[var(--ink-paper)] transition-opacity hover:opacity-90"
						title="Drag to bookmark bar"
					>
						→ henry.ink
					</a>
				</section>

				<section className="mt-8 border-t border-[var(--ink-rule)] pt-6">
					<h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-[var(--ink-muted)]">
						Manual installation
					</h2>
					<p className="mb-3 text-sm text-[var(--ink-muted)]">
						Or create a bookmark and paste this as its URL:
					</p>
					<pre className="overflow-x-auto rounded-md border border-[var(--ink-rule)] bg-[var(--ink-surface)] p-3.5 text-xs">
						<code>{bookmarkletCode}</code>
					</pre>
					<button
						onClick={copyBookmarklet}
						className="mt-3 min-h-10 rounded-md border border-[var(--ink-rule)] px-3.5 py-1.5 text-xs font-medium text-[var(--ink-text)] transition-colors hover:bg-[var(--ink-surface)]"
					>
						<span aria-live="polite">
							{copyState.value === "copied" ? "Copied" : copyState.value === "failed" ? "Copy failed" : "Copy"}
						</span>
					</button>
				</section>
			</div>
		</div>
	);
}
