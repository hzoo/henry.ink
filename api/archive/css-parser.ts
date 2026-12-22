import * as lightning from "lightningcss";

const MAX_NESTING = 256;

export function isNestedTooDeeply(css: string): boolean {
  let depth = 0;
  for (let index = 0; index < css.length; index++) {
    switch (css[index]) {
      case "\\": index++; break;
      case "/":
        if (css[index + 1] !== "*") break;
        index = css.indexOf("*/", index + 2) + 1;
        if (!index) return false;
        break;
      case '"': case "'": {
        const quote = css[index];
        while (++index < css.length && css[index] !== quote && css[index] !== "\n") if (css[index] === "\\") index++;
        break;
      }
      case "{": case "(": case "[":
        if (++depth > MAX_NESTING) return true;
        break;
      case "}": case ")": case "]":
        if (depth) depth--;
        break;
    }
  }
  return false;
}

// lightningcss recurses per level: a few thousand levels overflow the native
// stack, which kills the process on macOS and hangs it on Linux.
function guard(code: Uint8Array): void {
  if (isNestedTooDeeply(Buffer.from(code.buffer, code.byteOffset, code.byteLength).toString())) {
    throw new RangeError("CSS is nested too deeply");
  }
}

export const transform: typeof lightning.transform = options => {
  guard(options.code);
  return lightning.transform(options);
};

export const transformStyleAttribute: typeof lightning.transformStyleAttribute = options => {
  guard(options.code);
  return lightning.transformStyleAttribute(options);
};
