import { expect, test } from "bun:test";
import { webUrl } from "@/src/lib/utils/webUrl";

test("only http(s) URLs may become link targets", () => {
	expect(webUrl("https://example.com/a?b=c#d")).toBe("https://example.com/a?b=c#d");
	expect(webUrl("http://example.com")).toBe("http://example.com");
	for (const value of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "blob:https://example.com/id", "intent://x", "/relative", "", undefined, null, 7]) {
		expect(webUrl(value)).toBeUndefined();
	}
});
