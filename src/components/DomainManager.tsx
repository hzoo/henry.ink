import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef } from "preact/hooks";
import { ReaderIcon } from "@/src/components/ReaderIcon";
import { SiteChoice } from "@/src/components/SiteChoice";
import { domainSettings } from "@/src/lib/settings";

export function DomainManager({ onClose }: { onClose: () => void }) {
	const domains = Object.keys(domainSettings.value || {});
	const dialogRef = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	return createPortal(
		<dialog
			ref={dialogRef}
			aria-labelledby="domain-manager-title"
			class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none items-center justify-center border-0 bg-transparent p-4 backdrop:bg-black/30 open:flex"
			onCancel={event => {
				event.preventDefault();
				onClose();
			}}
			onMouseDown={event => {
				event.stopPropagation();
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div class="flex max-h-[min(32rem,90vh)] w-full max-w-md flex-col rounded-lg border border-[var(--ink-rule)] bg-[var(--ink-paper)] text-[var(--ink-text)] shadow-xl">
				<div class="flex h-11 shrink-0 items-center justify-between border-b border-[var(--ink-rule)] pl-4 pr-1">
					<h2 id="domain-manager-title" class="text-xs font-medium">Sites</h2>
					<button type="button" onClick={onClose} class="reader-icon-button text-[var(--ink-muted)] hover:text-[var(--ink-text)]" aria-label="Close">
						<ReaderIcon name="close" />
					</button>
				</div>
				<div class="overflow-y-auto overscroll-contain">
					{domains.length ? (
						<ul class="divide-y divide-[var(--ink-rule)]">
							{domains.map(domain => (
								<li key={domain} class="flex items-center gap-3 py-1 pl-4 pr-2">
									<span class="min-w-0 flex-1 truncate font-mono text-xs" title={domain}>{domain}</span>
									<SiteChoice domain={domain} />
								</li>
							))}
						</ul>
					) : <p class="p-5 text-sm text-[var(--ink-muted)]">No sites allowed or blocked yet.</p>}
				</div>
			</div>
		</dialog>,
		document.body,
	);
}
