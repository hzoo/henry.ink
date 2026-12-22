import { useSignal, type Signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { isEditable } from "./watchSelection";

export interface PopupAction {
	title: string;
	shortcut: string;
	onClick: (selection: string) => void;
	icon?: string;
}

interface MultiButtonSelectionPopupProps {
	position: Signal<{ top: number; left: number }>;
	actions: PopupAction[];
}

const MultiButtonSelectionPopup = ({ position, actions }: MultiButtonSelectionPopupProps) => {
	const animatingIndex = useSignal<number | null>(null);

	// Takes the text at the moment of the press, before the page can change it.
	const run = (index: number) => {
		const selection = window.getSelection()?.toString();
		if (!selection) return;
		animatingIndex.value = index;
		setTimeout(() => {
			actions[index]?.onClick(selection);
			animatingIndex.value = null;
		}, 150);
	};

	useEffect(() => {
		const controller = new AbortController();
		const onKeyDown = (event: KeyboardEvent) => {
			// composedPath sees the real target inside a shadow root; event.target is only its host.
			if (!event.isTrusted || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
				isEditable(event.composedPath()[0])) {
				return;
			}
		
			const actionIndex = actions.findIndex(
				action => event.key.toLowerCase() === action.shortcut.toLowerCase()
			);
			
			if (actionIndex !== -1) {
				event.preventDefault();
				event.stopPropagation();
				run(actionIndex);
			}
		};

		document.addEventListener("keydown", onKeyDown, { signal: controller.signal });
		return () => controller.abort();
	}, [actions, animatingIndex]);

	return (
		<div
			className={`font-sans leading-normal text-[12px] absolute z-10 flex items-center gap-0.5 rounded-lg border p-1 whitespace-nowrap min-w-max transition-all duration-150 ease-out bg-white dark:bg-gray-800 border-blue-200 dark:border-blue-300/30`}
			style={{
				top: 0,
				left: 0,
				transform: `translate(${position.value.left}px, ${position.value.top}px)`,
				userSelect: "none",
			}}
			onMouseDown={(e) => e.preventDefault()}
		>
			{actions.map((action, index) => (
				<div key={action.title} className="contents">
					<button
						className={`inline-flex flex-shrink-0 items-center gap-1 rounded px-1.5 py-1 text-gray-700 hover:bg-blue-100 
									 dark:text-gray-300 dark:hover:bg-blue-700/50 transition-colors
									 ${animatingIndex.value === index ? 'bg-blue-100 dark:bg-blue-700/50' : ''}`}
						onClick={(e) => {
							e.preventDefault();
							e.stopPropagation();
							if (e.isTrusted) run(index);
						}}
					>
						{action.icon && <span className="text-sm">{action.icon}</span>}
						{action.title}
						<kbd
							className="flex items-center justify-center rounded-sm bg-gray-200 px-1 py-0.5 text-xs text-gray-900 
										 dark:bg-gray-600 dark:text-gray-100"
						>
							{action.shortcut.toUpperCase()}
						</kbd>
					</button>
					{index < actions.length - 1 && (
						<div className="w-px h-4 bg-gray-300 dark:bg-gray-600" />
					)}
				</div>
			))}
		</div>
	);
};

export default MultiButtonSelectionPopup;
