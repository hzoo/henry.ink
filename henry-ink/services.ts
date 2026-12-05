import { useSignalEffect } from "@preact/signals";
import { useLocation } from "preact-iso";
import { contentStateSignal, contentModeSignal, contentRevision, type ContentMode } from "@/henry-ink/signals";
import { archiveCache } from "@/henry-ink/reader/archive-cache";
import { currentUrl } from "@/src/lib/messaging";
import { useEffect, useRef } from "preact/hooks";
import { extractYouTubeVideoId } from "@/henry-ink/embed/youtube";
import { isSafeLiveEmbedUrl, parseReaderTarget, withReaderParams } from '@/henry-ink/reader/url';

// Synchronously seed currentUrl on initial page load so Render 1 skips the landing page flash.
if (typeof window !== 'undefined' && window.location.pathname.length > 1) {
	const initial = parseReaderTarget(window.location.pathname + window.location.search);
	if (initial && !currentUrl.value) {
		currentUrl.value = initial.targetUrl;
	}
}

async function fetchSimplifiedContent(inputUrl: string, mode: ContentMode, signal: AbortSignal) {
	const parsed = parseReaderTarget(inputUrl);

	if (!parsed) {
		contentStateSignal.value = {
			type: "error",
			message: "Invalid URL provided for fetching. Please enter a valid domain (e.g., example.com).",
			mode,
		};
		return;
	}

	const targetUrl = parsed.targetUrl;

	const videoId = extractYouTubeVideoId(targetUrl);
	if (videoId) {
		if (mode !== 'embed') {
			contentModeSignal.value = 'embed';
			return;
		}

		if (signal.aborted) return;
		contentStateSignal.value = {
			type: 'success',
			url: targetUrl,
			content: '',
			mode: 'embed',
			embed: { provider: 'youtube', originalUrl: targetUrl, videoId },
		};
		return;
	}

	if (mode === 'embed') {
		contentModeSignal.value = 'archive';
		return;
	}

	const existing = contentStateSignal.peek();
	const samePageSwitch = existing.type === 'success' && existing.url === targetUrl;
	if (!samePageSwitch) {
		contentStateSignal.value = { type: "loading", mode };
	}

	try {
		const archive = await archiveCache.read(targetUrl, mode, signal, () => {
			if (!signal.aborted) contentStateSignal.value = { type: 'loading', mode, message: 'Article service is busy. Waiting to retry...' };
		});
		if (signal.aborted) return;
		const liveTarget = archive.resolvedUrl || targetUrl;
		const canLive = Boolean(archive.frameable) && isSafeLiveEmbedUrl(liveTarget);
		const effectiveMode: ContentMode = mode === 'live' && !canLive ? 'archive' : mode;
		if (effectiveMode !== mode) {
			contentModeSignal.value = effectiveMode;
			return;
		}
		contentStateSignal.value = {
			type: "success",
			url: targetUrl,
			content: archive.textContent,
			resolvedUrl: archive.resolvedUrl,
			title: archive.title,
			mode: effectiveMode,
			html: archive.html,
			css: archive.css,
			frameable: canLive,
			hasCanvas: archive.hasCanvas,
			htmlAttrs: archive.htmlAttrs,
			bodyAttrs: archive.bodyAttrs,
		};
	} catch (e: unknown) {
		if (signal.aborted) return;
		console.error("Fetch error:", e);
		contentStateSignal.value = {
			type: "error",
			message: e instanceof Error ? e.message : "An unexpected error occurred while fetching content.",
			mode,
		};
	}
}

export function useUrlPathSyncer() {
	const location = useLocation();
	const lastUrl = useRef<string>('');

	useEffect(() => {
		const currentPath = location.url;
		if (currentPath.length > 1 && currentPath.startsWith("/")) {
			const parsed = parseReaderTarget(currentPath);
			if (parsed) {
				if (lastUrl.current && lastUrl.current !== parsed.targetUrl && contentModeSignal.value === 'live') {
					contentModeSignal.value = 'archive';
				}
				lastUrl.current = parsed.targetUrl;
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
			fetchSimplifiedContent(url, mode, controller.signal);
		} else if (!url) {
			contentStateSignal.value = { type: "idle" };
		}
		return () => controller.abort();
	});
}
