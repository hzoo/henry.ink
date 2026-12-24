import { domainSettings, setDomainStatus } from "@/src/lib/settings";

/** Whether a site may be searched without asking. No choice means each search is asked for. */
export function SiteChoice({ domain }: { domain: string }) {
	const status = domainSettings.value[domain];
	return (
		<div class="-ml-[10px] flex shrink-0 items-center" role="group" aria-label={`Automatic search on ${domain}`}>
			<button type="button" class="ink-choice" aria-pressed={status === "a"} onClick={() => setDomainStatus(domain, "a")}>Allow</button>
			<button type="button" class="ink-choice" aria-pressed={status === "b"} onClick={() => setDomainStatus(domain, "b")}>Block</button>
			{status && <button type="button" class="ink-choice" onClick={event => {
				event.currentTarget.parentElement?.querySelector("button")?.focus();
				setDomainStatus(domain, null);
			}}>Clear</button>}
		</div>
	);
}
