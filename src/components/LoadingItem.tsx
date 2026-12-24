import { memo } from "preact/compat";

const LoadingItem = memo(() => (
	<div class="p-3 border-b border-[var(--ink-rule)]">
		<div class="flex gap-2">
			<div class="w-10 h-10 rounded-full bg-[var(--ink-rule)] motion-safe:animate-pulse" />
			<div class="flex-1 space-y-2">
				<div class="h-4 bg-[var(--ink-rule)] rounded motion-safe:animate-pulse w-3/5" />
				<div class="h-4 bg-[var(--ink-rule)] rounded motion-safe:animate-pulse w-full" />
				<div class="h-4 bg-[var(--ink-rule)] rounded motion-safe:animate-pulse w-2/5" />
			</div>
		</div>
	</div>
));

const LoadingItemList = memo(({ length = 3 }: { length?: number }) => (
	<div role="status" aria-label="Loading">
		{Array.from({ length }).map((_, index) => (
			<LoadingItem key={index} />
		))}
	</div>
));

export { LoadingItem, LoadingItemList };
