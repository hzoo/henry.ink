import type { ContentScriptContext } from "#imports";
import { createShadowRootUi } from "wxt/utils/content-script-ui/shadow-root";
import { render } from "preact";
import "../styles.css";
import MultiButtonSelectionPopup, { type PopupAction } from "./MultiButtonSelectionPopup";
import { watchSelection, type PopupState } from "./watchSelection";

const pingMessage = {
	type: "PING_SIDEPANEL",
	from: "content",
};

// Out of flow on the root element, so the page's body, flex and grid layouts never see it.
// It has to be a shadow rule: WXT's `all: initial !important` on :host outranks inline styles.
const HOST_CSS = `:host {
	position: absolute !important;
	top: 0 !important;
	left: 0 !important;
	display: block !important;
	width: 0 !important;
	height: 0 !important;
	overflow: visible !important;
	z-index: 2147483647 !important;
}`;

async function checkSidepanelOpen() {
	try {
		const response = await browser.runtime.sendMessage(pingMessage);
		if (response && response.type === "PONG_SIDEPANEL" && response.showPopup) {
			return true;
		}
	} catch {
		return false;
	}
	return false;
}

function sendSelection(selection: string) {
	const message = {
		type: "SELECTION",
		from: "content",
		data: { selection },
	};
	browser.runtime.sendMessage(message).catch(console.error);
}

const actions: PopupAction[] = [
	{
		title: "Quote",
		shortcut: "q",
		onClick: sendSelection,
		icon: "💬"
	},
];

export default defineContentScript({
	matches: ["<all_urls>"],
	cssInjectionMode: "ui",

	main(ctx) {
		watchSelection({
			canShow: checkSidepanelOpen,
			mount: (state) => mountPopup(ctx, state),
			signal: ctx.signal,
		});
	},
});

function Popup({ visible, position }: PopupState) {
	return visible.value ? <MultiButtonSelectionPopup position={position} actions={actions} /> : null;
}

async function mountPopup(ctx: ContentScriptContext, state: PopupState) {
	const ui = await createShadowRootUi(ctx, {
		name: "selection-popup-ui",
		position: "inline",
		anchor: () => document.documentElement,
		css: HOST_CSS,
		onMount(container: HTMLElement) {
			render(<Popup {...state} />, container);
		},
	});
	ui.mount();
	return ui.shadowHost;
}
