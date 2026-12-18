import { describe, expect, test } from "bun:test";
import { clientIp, RateLimiter } from "@/api/rate-limit";

function reqWithIp(header: string) {
	return new Request("https://api.henry.ink/api/archive", {
		headers: { "X-Forwarded-For": header },
	});
}

describe("clientIp", () => {
	test("buckets normal IPv6 addresses by /64", () => {
		expect(clientIp(reqWithIp("2001:0db8:0000:0001::1"))).toBe("2001:db8:0:1::/64");
		expect(clientIp(reqWithIp("2001:db8:0:1::ffff"))).toBe("2001:db8:0:1::/64");
	});

	test("keeps IPv4-mapped IPv6 addresses (dotted and hex) in distinct per-IPv4 buckets", () => {
		expect(clientIp(reqWithIp("::ffff:203.0.113.1"))).toBe("203.0.113.1");
		expect(clientIp(reqWithIp("::ffff:198.51.100.7"))).toBe("198.51.100.7");
		expect(clientIp(reqWithIp("::ffff:cb00:7101"))).toBe("203.0.113.1");
		expect(clientIp(reqWithIp("0:0:0:0:0:ffff:c633:6407"))).toBe("198.51.100.7");
	});

	test("does not throw on malformed IPv6 inputs with excessive segments or multiple ::", () => {
		expect(() => clientIp(reqWithIp("1:2:3:4:5:6:7:8::9"))).not.toThrow();
		expect(() => clientIp(reqWithIp("2001::db8::1"))).not.toThrow();
		expect(() => clientIp(reqWithIp("1:2:3"))).not.toThrow();
	});
});

describe("RateLimiter", () => {
	test("a flood of new clients evicts idle buckets, never an active client's spent one", () => {
		const limiter = new RateLimiter(1, 0, 3);
		try {
			expect(limiter.consume("abuser")).toBe(true);
			expect(limiter.consume("abuser")).toBe(false);
			for (let i = 0; i < 10; i++) {
				expect(limiter.consume(`fresh-${i}`)).toBe(true);
				expect(limiter.consume("abuser")).toBe(false);
			}
			expect(limiter.consume("fresh-9")).toBe(false);
		} finally {
			limiter.close();
		}
	});
});
