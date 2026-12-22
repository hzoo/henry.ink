import { expect, test } from "bun:test";
import { isNestedTooDeeply } from "@/api/archive/css-parser";

test("counts only real nesting", () => {
  expect(isNestedTooDeeply("a{b(c[".repeat(100))).toBe(true);
  expect(isNestedTooDeeply("a{color:red}".repeat(10_000))).toBe(false);
  expect(isNestedTooDeeply(`a{content:"${"{".repeat(1000)}"}`)).toBe(false);
  expect(isNestedTooDeeply(`/*${"{".repeat(1000)}*/a{}`)).toBe(false);
  expect(isNestedTooDeeply("\\{".repeat(1000))).toBe(false);
  expect(isNestedTooDeeply(`${'a{content:"}";'.repeat(300)}`)).toBe(true);
  expect(isNestedTooDeeply("a{/*}*/".repeat(300))).toBe(true);
});
