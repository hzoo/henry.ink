import { memo } from "preact/compat";
import type { ErrorState } from "@/src/lib/signals";

interface ErrorMessageProps {
	// Accept either the ErrorState object or a simple string
	message: ErrorState | string | null;
}

// Reusable component for displaying error messages
// Memoized to prevent unnecessary re-renders
export const ErrorMessage = memo(
	({ message }: ErrorMessageProps) => {
		if (!message) return null;

		// Determine message text and link (if any)
		// A bare string is a raw request failure; only ErrorState carries reader copy.
		const messageText = typeof message === "string" ? "Bluesky discussions couldn’t be loaded." : message.message;
		const messageLink =
			typeof message === "object" && message?.link ? message.link : null;

		return (
			<div class="px-4 pt-4 text-sm text-[var(--ink-text)]">
				<span>
					{messageText}
					{messageLink && (
						<a
							href={messageLink}
							target="_blank"
							rel="noopener noreferrer"
							class="ml-1 underline underline-offset-4"
						>
							Link
						</a>
					)}
				</span>
			</div>
		);
	},
);
