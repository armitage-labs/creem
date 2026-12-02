// @vitest-environment jsdom
// The rendered HTML as the browser parses it: decoded attributes, resolved
// URLs and the text a person sees.
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown.js";

const SAFE_PROTOCOLS = ["http:", "https:", "mailto:", "tel:"];

const parse = (md: string) => {
  const element = document.createElement("div");
  element.innerHTML = renderMarkdown(md);
  return element;
};

/** The protocol each link and image resolves to, from a page on https. */
const protocols = (element: HTMLElement) =>
  [...element.querySelectorAll("a[href], img[src]")].map(
    (node) =>
      new URL(
        node.getAttribute("href") ?? node.getAttribute("src")!,
        "https://shop.example/pricing/",
      ).protocol,
  );

describe("rendered descriptions, as the browser parses them", () => {
  it.each([
    "[x](&fjlig;avascript:alert(1))",
    "[x](java&Tab;script:alert(1))",
    "[x](javascript&colon;alert(1))",
    "[x](&#32;javascript:alert(1))",
    "[x](a&foo;b/c.html)",
    "[x](jav&amp;ascript:alert(1))",
    "![x](&fjlig;avascript:alert(1))",
  ])("links %s to no unsafe protocol", (md) => {
    for (const protocol of protocols(parse(md))) {
      expect(SAFE_PROTOCOLS).toContain(protocol);
    }
  });

  it.each([
    ["[x](docs/a&foo;b.html)", "https:"],
    ["[x](%72ead:guide)", "https:"],
    ["[x](< notes:chapter>)", "https:"],
    ["[x](mailto:support@example.com)", "mailto:"],
  ])("keeps %s as a link", (md, protocol) => {
    expect(protocols(parse(md))).toEqual([protocol]);
  });

  it("shows a blocked image's alt text as plain text", () => {
    const element = parse(
      "![*Pro* &amp; <b>team</b> `plan`](javascript:alert(1))",
    );
    expect(element.querySelector("img, b, em")).toBeNull();
    expect(element.textContent?.trim()).toBe("Pro & <b>team</b> plan");
  });
});
