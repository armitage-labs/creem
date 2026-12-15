import { describe, expect, it } from "vitest";
import { renderMarkdown, renderMarkdownInline } from "./markdown.js";

describe("renderMarkdown", () => {
  it("renders basic markdown to HTML", () => {
    const result = renderMarkdown("**bold** text");
    expect(result).toContain("<strong>bold</strong>");
    expect(result).toContain("text");
  });

  it("returns empty string for null input", () => {
    expect(renderMarkdown(null)).toBe("");
  });

  it("returns empty string for undefined input", () => {
    expect(renderMarkdown(undefined)).toBe("");
  });

  it("returns empty string for empty string input", () => {
    expect(renderMarkdown("")).toBe("");
  });

  it("renders GFM line breaks", () => {
    const result = renderMarkdown("line1\nline2");
    expect(result).toContain("<br");
  });

  it("renders GFM tables", () => {
    const result = renderMarkdown("| col1 | col2 |\n| --- | --- |\n| a | b |");
    expect(result).toContain("<table>");
    expect(result).toContain("<th>");
    expect(result).toContain("<td>");
  });

  it("renders blockquotes", () => {
    const result = renderMarkdown("> Important note");
    expect(result).toContain("<blockquote>");
    expect(result).toContain("Important note");
  });

  it("preserves emoji characters like checkmarks and crosses", () => {
    const result = renderMarkdown("\u2714\uFE0F feature A\n\u274C feature B");
    expect(result).toContain("\u2714");
    expect(result).toContain("\u274C");
  });
});

describe("renderMarkdownInline", () => {
  it("renders inline markdown without wrapping p tags", () => {
    const result = renderMarkdownInline("**bold** text");
    expect(result).toContain("<strong>bold</strong>");
    expect(result).not.toContain("<p>");
  });

  it("returns empty string for null input", () => {
    expect(renderMarkdownInline(null)).toBe("");
  });

  it("returns empty string for undefined input", () => {
    expect(renderMarkdownInline(undefined)).toBe("");
  });
});

describe("raw HTML and unsafe URLs", () => {
  it("escapes inline HTML so it shows as text", () => {
    const result = renderMarkdown("a <b>b</b> c");
    expect(result).toBe("<p>a &lt;b&gt;b&lt;/b&gt; c</p>\n");
  });

  it("escapes an event-handler attribute instead of rendering the element", () => {
    const result = renderMarkdown("<img src=x onerror=alert(1)>");
    expect(result).not.toContain("<img");
    expect(result).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("escapes a script block", () => {
    const result = renderMarkdown("<script>alert(1)</script>");
    expect(result).not.toContain("<script");
    expect(result).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("escapes block HTML", () => {
    const result = renderMarkdown(
      "intro\n\n<div onclick=alert(1)>\nblock\n</div>",
    );
    expect(result).not.toContain("<div");
    expect(result).toContain("&lt;div onclick=alert(1)&gt;");
  });

  it("escapes raw HTML in inline rendering", () => {
    const result = renderMarkdownInline(
      "**x** <span onmouseover=alert(1)>y</span>",
    );
    expect(result).toContain("<strong>x</strong>");
    expect(result).not.toContain("<span");
  });

  it.each([
    "a <code><img src=x onerror=alert(1)// </code> b",
    "a <pre>x <img src=x onerror=alert(1) </pre>",
    "a <kbd><svg onload=alert(1) </kbd>",
    'a <script>"x" <svg onload=alert(1) </script>',
  ])("escapes the text inside raw-block tags in %s", (md) => {
    for (const result of [renderMarkdown(md), renderMarkdownInline(md)]) {
      expect(result).not.toMatch(/<(?!\/?p>)/);
      expect(result).toContain("&lt;");
    }
  });

  it("keeps code spans escaped as before", () => {
    expect(renderMarkdown("`<b>`")).toBe("<p><code>&lt;b&gt;</code></p>\n");
  });

  it.each([
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x]( javascript:alert(1))",
    "[x](javascript&#58;alert(1))",
    "[x](&#x6A;avascript:alert(1))",
    "[x](data:text/html,hi)",
    "[x](vbscript:msgbox(1))",
    "[x](javascript&#58alert(1))",
    "[x](javascript&colon;alert(1))",
    "[x](java&Tab;script:alert(1))",
    "[x](java&NewLine;script:alert(1))",
    "[x](javascript&#x3A;alert(1))",
    "[x](JAVASCRIPT:alert(1))",
    "[x](&fjlig;avascript:alert(1))",
    // A named reference before the path that the filter can't decode.
    "[x](a&foo;b/c.html)",
  ])("renders %s as its text without a link", (md) => {
    expect(renderMarkdown(md)).toBe("<p>x</p>\n");
  });

  it("renders an image with an unsafe URL as its escaped alt text", () => {
    const result = renderMarkdown("![a <b>](javascript:alert(1))");
    expect(result).not.toContain("<img");
    expect(result).not.toContain("<b>");
  });

  it.each([
    ["[docs](https://creem.io/docs)", 'href="https://creem.io/docs"'],
    ["[plain](http://example.com)", 'href="http://example.com"'],
    ["[mail](mailto:support@example.com)", 'href="mailto:support@example.com"'],
    ["[call](tel:+123)", 'href="tel:+123"'],
    ["[terms](/terms)", 'href="/terms"'],
    ["[faq](#faq)", 'href="#faq"'],
    ["[next](./next?a=b:c)", 'href="./next?a=b:c"'],
    ["www.example.com", 'href="http://www.example.com"'],
    [
      "[r&d](research&development/index.html)",
      'href="research&development/index.html"',
    ],
    ["[q](?a=1&b=2)", 'href="?a=1&b=2"'],
    ["[enc](https&#58;//example.com)", 'href="https&#58;//example.com"'],
    // The browser doesn't percent-decode before reading the scheme, so these
    // are relative paths.
    ["[guide](guide%3Ainstall.html)", 'href="guide%3Ainstall.html"'],
    ["[x](javascript%3Aalert(1))", 'href="javascript%3Aalert(1)"'],
    // A named reference that spells no scheme character stays as written.
    ["[x](docs/a&foo;b.html)", 'href="docs/a&foo;b.html"'],
    // No scheme at the start, so the browser resolves these as relative.
    ["[read](%72ead:guide)", 'href="%72ead:guide"'],
    ["[x](%6A%61vascript:alert(1))", 'href="%6A%61vascript:alert(1)"'],
  ])("keeps the safe link %s", (md, href) => {
    expect(renderMarkdown(md)).toContain(href);
  });

  it("keeps an image with a safe URL", () => {
    expect(renderMarkdown("![logo](https://example.com/logo.png)")).toContain(
      '<img src="https://example.com/logo.png" alt="logo">',
    );
  });
});

describe("URL whitespace", () => {
  // Marked percent-encodes literal whitespace and control characters, so the
  // browser doesn't drop them: these are relative paths.
  it.each([
    ["[x](< notes:chapter>)", 'href="%20notes:chapter"'],
    ["[x](<\u0001javascript:alert(1)>)", 'href="%01javascript:alert(1)"'],
  ])("keeps %s, with literal whitespace, as a relative link", (md, href) => {
    expect(renderMarkdown(md)).toContain(href);
  });

  // Whitespace spelled as a character reference is decoded in the attribute,
  // and the browser then drops or trims it before it reads the scheme.
  it.each([
    "[x](&#32;javascript:alert(1))",
    "[x](&#1;javascript:alert(1))",
    "[x](java&#9;script:alert(1))",
    "[x](java&#x0A;script:alert(1))",
    "[x](java&#13;script:alert(1))",
  ])("refuses %s, with whitespace from a reference", (md) => {
    expect(renderMarkdown(md)).toBe("<p>x</p>\n");
  });
});
