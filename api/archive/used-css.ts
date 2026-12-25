import type { Selector, SelectorComponent } from "lightningcss";
import { transform } from "@/api/archive/css-parser";

interface Names { classes: Set<string>; ids: Set<string>; elements: Set<string>; data: Set<string> }

function namesIn(document: Document): Names {
  const names: Names = { classes: new Set(), ids: new Set(), elements: new Set(), data: new Set() };
  for (const element of [document.documentElement, ...document.documentElement.querySelectorAll("*")]) {
    names.elements.add(element.localName.toLowerCase());
    for (const { name, value } of element.attributes) {
      const attribute = name.toLowerCase();
      if (attribute === "id") names.ids.add(value.toLowerCase());
      else if (attribute === "class") for (const token of value.toLowerCase().split(/\s+/)) names.classes.add(token);
      else if (attribute.startsWith("data-")) names.data.add(attribute);
    }
  }
  return names;
}

function absent(component: SelectorComponent, names: Names): boolean {
  switch (component.type) {
    case "class": return !names.classes.has(component.name.toLowerCase());
    case "id": return !names.ids.has(component.name.toLowerCase());
    case "type": return !names.elements.has(component.name.toLowerCase());
    // Only data-* is fixed: a reader can change others, such as <details open>.
    case "attribute": return component.name.toLowerCase().startsWith("data-") && !names.data.has(component.name.toLowerCase());
    case "pseudo-class":
      return (component.kind === "is" || component.kind === "where") && component.selectors.length > 0
        && component.selectors.every(selector => cannotMatch(selector, names));
    default: return false;
  }
}

const cannotMatch = (selector: Selector, names: Names): boolean => selector.some(component => absent(component, names));

/**
 * Drops rules that need a class, id, element or data attribute the cleaned page
 * does not have. The page runs no scripts, so none can appear later.
 */
export function usedCss(css: string, document: Document): string {
  if (!css.trim()) return css;
  const names = namesIn(document);
  try {
    return transform({
      filename: "used.css",
      code: Buffer.from(css),
      errorRecovery: true,
      visitor: {
        Rule: {
          style({ value }) {
            if (!value.rules?.length && value.selectors.every(selector => cannotMatch(selector, names))) return [];
          },
        },
      },
    }).code.toString();
  } catch { return css; }
}
