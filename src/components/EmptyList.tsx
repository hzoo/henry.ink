import type { ComponentChildren } from "preact";
import { autoFetchEnabled, setDomainStatus } from "@/src/lib/settings";
import { isAllowed, currentDomain, isSearchableUrl, isBlocked, showCommentDialog } from "@/src/lib/messaging";

function State({ title, detail, children }: { title: string; detail?: ComponentChildren; children?: ComponentChildren }) {
	return (
		<div class="p-5 text-sm">
			<p>{title}</p>
			{detail && <p class="mt-1 text-xs leading-relaxed text-[var(--ink-muted)]">{detail}</p>}
			{children && <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>}
		</div>
	);
}

export function EmptyList({ autoAllowDomain, onSearch }: { autoAllowDomain?: string; onSearch: () => void }) {
	const domain = currentDomain.value;
	const allowed = autoAllowDomain === window.location.hostname || isAllowed.value;
	const allow = <button type="button" class="ink-button" onClick={() => setDomainStatus(domain, "a")}>Allow this site</button>;
	const search = (style: string) => <button type="button" class={style} onClick={onSearch}>Search Bluesky</button>;
	const comment = (style: string) => <button type="button" class={style} onClick={() => { showCommentDialog.value = true; }}>Add a comment</button>;
	const block = !autoAllowDomain && <button type="button" class="ink-action" onClick={() => setDomainStatus(domain, "b")}>Block this site</button>;

	if (isBlocked.value) {
		return <State title="Site blocked" detail={<>Nothing on <span class="font-mono">{domain}</span> is searched.</>}>{allow}</State>;
	}
	if (!isSearchableUrl.value) return <State title="Open a web page to see Bluesky discussions." />;
	if (!autoFetchEnabled.value) {
		return <State title="Automatic search is off.">{search("ink-button")}{comment("ink-action")}{block}</State>;
	}
	if (!allowed) {
		return <State title="Search this site automatically?" detail={<>Each page you open on <span class="font-mono">{domain}</span> would be looked up on Bluesky.</>}>
			{allow}{search("ink-action")}{block}
		</State>;
	}
	return <State title="No Bluesky posts yet">{comment("ink-button")}{!autoAllowDomain && search("ink-action")}{block}</State>;
}
