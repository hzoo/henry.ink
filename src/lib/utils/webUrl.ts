export function webUrl(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	try {
		const { protocol } = new URL(value);
		return protocol === "https:" || protocol === "http:" ? value : undefined;
	} catch {
		return undefined;
	}
}
