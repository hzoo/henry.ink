import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon } from "@/src/components/Icon";
import { domainSettings, setDomainStatus } from "@/src/lib/settings";

interface Props {
	onClose: () => void;
}

export function DomainManager({ onClose }: Props) {
	const currentSettingsArray = Object.entries(domainSettings.value || {});
	const dialogRef = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	const modal = (
		<dialog
			ref={dialogRef}
			aria-labelledby="domain-manager-title"
			className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent open:flex items-center justify-center backdrop:bg-black/30"
			onCancel={(e) => {
				e.preventDefault();
				onClose();
			}}
			onMouseDown={(e) => {
				e.stopPropagation();
				if (e.target === e.currentTarget) {
					onClose();
				}
			}}
		>
			<div className="bg-[var(--ink-paper)] border border-[var(--ink-rule)] shadow-xl rounded-lg w-full max-w-md mx-4 flex flex-col max-h-[min(32rem,90vh)]">
				{/* Fixed Header */}
				<div className="flex items-center justify-between p-4 border-b border-[var(--ink-rule)] flex-shrink-0">
					<h2 id="domain-manager-title" className="text-sm font-medium text-[var(--ink-text)]">
						Site settings
					</h2>
					<button
						onClick={onClose}
						className="inline-flex size-10 items-center justify-center rounded text-[var(--ink-muted)] hover:bg-[var(--ink-surface)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
						aria-label="Close"
					>
						<Icon name="xMark" className="h-5 w-5" />
					</button>
				</div>

				{/* Scrollable Content */}
				<div className="overflow-y-auto flex-1 overscroll-contain">
					{currentSettingsArray.length > 0 ? (
						<div className="divide-y divide-[var(--ink-rule)]">
							{currentSettingsArray.map(([domain, status]) => (
								<div
									key={domain}
									className="flex flex-col px-3 pt-3 pb-1 hover:bg-[var(--ink-surface)]"
								>
									<span className="text-sm text-[var(--ink-text)] truncate">
										{domain}
										<span
											className={`ml-2 text-xs ${status === "a" ? "text-[var(--ink-muted)]" : "text-[var(--ink-danger)]"}`}
										>
											{status === "a" ? "Allowed" : "Blocked"}
										</span>
									</span>
									<div className="flex items-center gap-1 -ml-2">
										<button
											title={`Allow ${domain}`}
											aria-label={`Allow ${domain}`}
											onClick={() => setDomainStatus(domain, "a")}
											disabled={status === "a"}
											className="min-h-10 rounded px-2 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
										>
											Allow
										</button>
										<button
											title={`Block ${domain}`}
											aria-label={`Block ${domain}`}
											onClick={() => setDomainStatus(domain, "b")}
											disabled={status === "b"}
											className="min-h-10 rounded px-2 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
										>
											Block
										</button>
										<button
											title={`Clear setting for ${domain}`}
											aria-label={`Clear setting for ${domain}`}
											onClick={() => setDomainStatus(domain, null)}
											className="min-h-10 rounded px-2 text-xs text-[var(--ink-muted)] hover:text-[var(--ink-text)] focus-visible:outline-2 focus-visible:outline-[var(--ink-accent)]"
										>
											Clear
										</button>
									</div>
								</div>
							))}
						</div>
					) : (
						<p className="text-center text-[var(--ink-muted)] p-4">
							No sites have specific settings yet. Default behavior applies.
						</p>
					)}
				</div>
			</div>
		</dialog>
	);

	return createPortal(modal, document.body);
}
