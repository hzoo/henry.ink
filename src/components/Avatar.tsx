export function Avatar({ src, name, size = 20 }: { src?: string | null; name: string; size?: number }) {
	const box = { width: `${size}px`, height: `${size}px` };
	return src
		? <img src={src} alt="" loading="lazy" style={box} class="shrink-0 rounded-full bg-[var(--ink-surface)] object-cover" />
		: <span aria-hidden="true" style={{ ...box, fontSize: `${size * 0.5}px` }} class="flex shrink-0 items-center justify-center rounded-full bg-[var(--ink-surface)] font-medium text-[var(--ink-muted)]">{[...name][0]?.toUpperCase()}</span>;
}
