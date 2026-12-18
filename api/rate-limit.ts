/**
 * Simple in-memory token-bucket rate limiter.
 * Keyed by client network (see clientIp). No dependencies.
 */

const MAX_BUCKETS = 100_000;

/**
 * The client's rate-limit key. The trusted reverse proxy must overwrite these
 * headers. IPv6 clients are keyed by their /64, since one host usually owns it.
 */
export function clientIp(req: Request): string {
	const ip = req.headers.get("X-Forwarded-For")?.split(",")[0]?.trim()
		|| req.headers.get("CF-Connecting-IP") || "unknown";
	if (!ip.includes(":")) return ip;
	const lower = ip.toLowerCase();
	const mappedV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
	if (mappedV4) return mappedV4[1];
	const parts = lower.split("::");
	if (parts.length > 2) return lower;
	const left = parts[0] ? parts[0].split(":") : [];
	const right = parts[1] ? parts[1].split(":") : [];
	const missing = parts.length === 2 ? 8 - left.length - right.length : 0;
	if (missing < 0 || (parts.length === 1 && left.length !== 8)) return lower;
	const groups = parts.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
	const norm = groups.map(g => g.replace(/^0+(?=.)/, ""));
	if (norm[0] === "0" && norm[1] === "0" && norm[2] === "0" && norm[3] === "0" && norm[4] === "0" && norm[5] === "ffff") {
		const hi = parseInt(norm[6], 16);
		const lo = parseInt(norm[7], 16);
		if (Number.isInteger(hi) && Number.isInteger(lo) && hi >= 0 && hi <= 0xffff && lo >= 0 && lo <= 0xffff) {
			return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
		}
	}
	return `${norm.slice(0, 4).join(":")}::/64`;
}

interface Bucket {
	tokens: number;
	lastRefill: number;
}

export class RateLimiter {
	private buckets = new Map<string, Bucket>();
	private maxTokens: number;
	private refillRate: number; // tokens per second
	private maxBuckets: number;
	private cleanupInterval: ReturnType<typeof setInterval>;

	/**
	 * @param maxTokens  Burst capacity per key
	 * @param refillRate Tokens restored per second
	 */
	constructor(maxTokens: number, refillRate: number, maxBuckets = MAX_BUCKETS) {
		this.maxTokens = maxTokens;
		this.refillRate = refillRate;
		this.maxBuckets = maxBuckets;

		// Evict stale buckets every 5 minutes
		this.cleanupInterval = setInterval(() => {
			const cutoff = Date.now() - 5 * 60 * 1000;
			for (const [key, bucket] of this.buckets) {
				if (bucket.lastRefill < cutoff) this.buckets.delete(key);
			}
		}, 5 * 60 * 1000);
		this.cleanupInterval.unref?.();
	}

	/** Returns true if the request is allowed, false if rate-limited. */
	consume(key: string): boolean {
		const now = Date.now();
		let bucket = this.buckets.get(key);

		if (bucket) {
			this.buckets.delete(key);
		} else {
			if (this.buckets.size >= this.maxBuckets) {
				this.buckets.delete(this.buckets.keys().next().value!);
			}
			bucket = { tokens: this.maxTokens, lastRefill: now };
		}
		// Map order is recency order, so a flood of new keys evicts only idle clients.
		this.buckets.set(key, bucket);

		// Refill tokens based on elapsed time
		const elapsed = (now - bucket.lastRefill) / 1000;
		bucket.tokens = Math.min(this.maxTokens, bucket.tokens + elapsed * this.refillRate);
		bucket.lastRefill = now;

		if (bucket.tokens < 1) {
			return false;
		}

		bucket.tokens -= 1;
		return true;
	}

	close() {
		clearInterval(this.cleanupInterval);
	}
}
