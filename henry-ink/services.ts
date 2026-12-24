import { useSignalEffect } from "@preact/signals";
import { useLocation } from "preact-iso";
import { contentStateSignal, contentModeSignal, contentRevision, videoIdSignal, type ArticleMode } from "@/henry-ink/signals";
import { archiveCache } from "@/henry-ink/reader/archive-cache";
import { ArchiveLoadError } from "@/henry-ink/reader/archive-request";
import { currentUrl } from "@/src/lib/messaging";
import { useEffect } from "preact/hooks";
import { parseReaderTarget, withReaderParams } from '@/src/lib/reader-url';

// Synchronously seed currentUrl on initial page load so Render 1 skips the landing page flash.
if (typeof window !== 'undefined' && window.location.pathname.length > 1) {
	const initial = parseReaderTarget(window.location.pathname + window.location.search);
	if (initial && !currentUrl.value) {
		currentUrl.value = initial.targetUrl;
	}
}

// The page being read keeps its capture until the reader leaves it, so both modes stay available.
let heldUrl = "";

async function fetchSimplifiedContent(inputUrl: string, mode: ArticleMode, signal: AbortSignal) {
	const parsed = parseReaderTarget(inputUrl);

	if (!parsed) {
		contentStateSignal.value = {
			type: "error",
			message: "Invalid URL provided for fetching. Please enter a valid domain (e.g., example.com).",
			mode,
			retryable: false,
		};
		return;
	}

	const targetUrl = parsed.targetUrl;

	if (heldUrl !== targetUrl) heldUrl = "";

	if (videoIdSignal.peek()) {
		contentStateSignal.value = { type: 'success', url: targetUrl, content: '', mode: 'embed' };
		return;
	}

	const existing = contentStateSignal.peek();
	const samePageSwitch = existing.type === 'success' && existing.url === targetUrl;
	if (samePageSwitch && existing.mode === mode) return;
	if (!samePageSwitch) {
		contentStateSignal.value = { type: "loading", mode };
	}

	try {
		const archive = await archiveCache.read(targetUrl, mode, signal, () => {
			if (!signal.aborted) contentStateSignal.value = { type: 'loading', mode, message: 'Article service is busy. Waiting to retry...' };
		}, heldUrl === targetUrl);
		if (signal.aborted) return;
		heldUrl = targetUrl;
		contentStateSignal.value = {
			type: "success",
			url: targetUrl,
			content: archive.textContent,
			resolvedUrl: archive.resolvedUrl,
			title: archive.title,
			mode,
			html: archive.html,
			css: archive.css,
			strippedScripts: archive.strippedScripts,
			htmlAttrs: archive.htmlAttrs,
			bodyAttrs: archive.bodyAttrs,
		};
	} catch (e: unknown) {
		if (signal.aborted) return;
		console.error("Fetch error:", e);
		contentStateSignal.value = {
			type: "error",
			message: e instanceof ArchiveLoadError ? e.message : "This page couldn’t be loaded.",
			mode,
			retryable: !(e instanceof ArchiveLoadError) || e.retryable,
			held: heldUrl === targetUrl,
		};
	}
}

export function useUrlPathSyncer() {
	const location = useLocation();

	useEffect(() => {
		const currentPath = location.url;
		if (currentPath.length > 1 && currentPath.startsWith("/")) {
			const parsed = parseReaderTarget(currentPath);
			if (parsed) {
				if (currentUrl.value !== parsed.targetUrl) {
					currentUrl.value = parsed.targetUrl;
				}
				const safeReaderUrl = new URL(
					currentPath.startsWith('//') ? '/' : currentPath,
					window.location.origin,
				);
				const post = safeReaderUrl.searchParams.get('post');
				const canonical = withReaderParams(parsed.canonicalPath, { post });
				const hash = parsed.hash || window.location.hash;
				const currentWithoutHash = currentPath.split('#')[0];
				if (currentWithoutHash !== canonical) {
					location.route(canonical + hash, true);
				}
			} else if (currentUrl.value) {
				currentUrl.value = "";
			}
		} else if (currentPath === "/" && currentUrl.value) {
			currentUrl.value = "";
		}
	}, [location.url]);
}

export function useContentFetcher() {
	useSignalEffect(() => {
		const url = currentUrl.value;
		const mode = contentModeSignal.value;
		contentRevision.value;
		const controller = new AbortController();

		if (url && parseReaderTarget(url)) {
			void fetchSimplifiedContent(url, mode, controller.signal);
		} else if (!url) {
			heldUrl = "";
			contentStateSignal.value = { type: "idle" };
		}
		return () => controller.abort();
	});
}
