import { signal, type Signal } from "@preact/signals";

const POPUP_ESTIMATED_WIDTH = 150;
const HORIZONTAL_PADDING = 10;
const POPUP_VERTICAL_OFFSET = 15;
const POPUP_ESTIMATED_HEIGHT = 38;
const VERTICAL_PADDING = 5;

// Two letters or digits: a word or a CJK phrase, not a stray character from a slipped click.
const QUOTABLE = /[\p{L}\p{N}][^\p{L}\p{N}]*[\p{L}\p{N}]/u;

export const isEditable = (node: unknown) =>
	node instanceof HTMLElement &&
	(node.isContentEditable || node.matches("input, textarea, select"));

const focusedElement = () => {
	let element = document.activeElement;
	while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
	return element;
};

/** Where the popup goes, in viewport coordinates, or null when there is nothing to quote. */
const popupSpot = (positionAtEnd: boolean): { top: number; left: number } | null => {
	const selection = window.getSelection();
	if (
		!selection ||
		selection.rangeCount === 0 ||
		!QUOTABLE.test(selection.toString()) ||
		isEditable(focusedElement())
	) {
		return null;
	}

	const rect = selection.getRangeAt(0).getBoundingClientRect();

	let isSelectingUpward = false;
	const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
	if (anchorNode && focusNode) {
		if (anchorNode === focusNode) {
			isSelectingUpward = focusOffset < anchorOffset;
		} else {
			isSelectingUpward = Boolean(
				anchorNode.compareDocumentPosition(focusNode) & Node.DOCUMENT_POSITION_PRECEDING,
			);
		}
	}

	// While dragging the popup stays out of the pointer's way; afterwards it sits where the selection ended.
	const above = positionAtEnd === isSelectingUpward;
	const idealTop = above
		? rect.top - POPUP_ESTIMATED_HEIGHT - POPUP_VERTICAL_OFFSET
		: rect.bottom + POPUP_VERTICAL_OFFSET;
	const idealLeft = rect.left + rect.width / 2 - POPUP_ESTIMATED_WIDTH / 2;

	return {
		top: Math.max(
			VERTICAL_PADDING,
			Math.min(idealTop, window.innerHeight - POPUP_ESTIMATED_HEIGHT - VERTICAL_PADDING),
		),
		left: Math.max(
			HORIZONTAL_PADDING,
			Math.min(idealLeft, window.innerWidth - POPUP_ESTIMATED_WIDTH - HORIZONTAL_PADDING),
		),
	};
};

export interface PopupState {
	visible: Signal<boolean>;
	/** Relative to the popup's host element. */
	position: Signal<{ top: number; left: number }>;
}

interface Options {
	canShow: () => Promise<boolean>;
	/** Adds the popup to the page; called once, the first time it is needed. */
	mount: (state: PopupState) => Promise<HTMLElement>;
	signal: AbortSignal;
}

export function watchSelection({ canShow, mount, signal: abort }: Options) {
	const state: PopupState = { visible: signal(false), position: signal({ top: 0, left: 0 }) };
	let mounted: Promise<HTMLElement> | undefined;
	let host: HTMLElement | undefined;
	let drag: Promise<boolean> | undefined;
	let latest = 0;

	const hide = () => {
		latest++;
		state.visible.value = false;
	};

	const place = (element: HTMLElement, positionAtEnd: boolean) => {
		const spot = popupSpot(positionAtEnd);
		if (!spot) return hide();
		// The host's own box absorbs scrolling and any offset the page puts on the root element.
		const origin = element.getBoundingClientRect();
		state.position.value = { top: spot.top - origin.top, left: spot.left - origin.left };
		state.visible.value = true;
	};

	const show = async (positionAtEnd: boolean, allowed = canShow()) => {
		const request = ++latest;
		if (!popupSpot(positionAtEnd)) return hide();
		const isAllowed = await allowed;
		if (request !== latest) return;
		if (!isAllowed) return hide();
		host = await (mounted ??= mount(state));
		if (request === latest) place(host, positionAtEnd);
	};

	const fromPopup = (event: Event) => host !== undefined && event.composedPath().includes(host);

	document.addEventListener("mousedown", (event) => {
		if (event.button === 0 && !fromPopup(event)) drag = canShow();
	}, { signal: abort });

	document.addEventListener("mouseup", (event) => {
		if (event.button !== 0 || !drag) return;
		drag = undefined;
		void show(true);
	}, { signal: abort });

	document.addEventListener("selectionchange", () => {
		if (drag) void show(false, drag);
		else if (state.visible.peek() && host) place(host, true);
	}, { signal: abort });

	// Every keyboard selection (Shift with arrows, Home, End...) finishes by releasing Shift.
	document.addEventListener("keyup", (event) => {
		if (event.key === "Shift" && !isEditable(event.composedPath()[0])) void show(true);
	}, { signal: abort });

	document.addEventListener("focusin", (event) => {
		if (isEditable(event.composedPath()[0])) hide();
	}, { signal: abort });
}
