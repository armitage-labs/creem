// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { describe, expect, it } from "vitest";
import { creemBaseCssPath, generateCreemBaseCss } from "./creem-base.mjs";

const srcDir = fileURLToPath(new URL("../src", import.meta.url));

/** The top-level cascade layer a selector's first rule sits in. */
const layerOf = (css, selector) => {
  const at =
    css.indexOf(`${selector}{`) === -1
      ? css.indexOf(`${selector} {`)
      : css.indexOf(`${selector}{`);
  expect(at, `${selector} is emitted`).toBeGreaterThan(-1);
  const open = [];
  for (const match of css
    .slice(0, at)
    .matchAll(/@layer\s+([\w-]+)\s*\{|\{|\}/g)) {
    if (match[0] === "}") open.pop();
    else open.push(match[1] ?? null);
  }
  return open.find((name) => name != null) ?? null;
};

describe("creem-base.css", () => {
  it("defines every creem-base: class the source renders", async () => {
    expect(readFileSync(creemBaseCssPath, "utf8")).toBe(
      await generateCreemBaseCss(srcDir),
    );
  });

  it("puts the defaults below an app's components and utilities", async () => {
    const input = [
      '@import "tailwindcss";',
      '@import "./library.css";',
      '@source inline("p-2");',
      "@layer components { .app-card { padding: 2px; } }",
    ].join("\n");
    const { css } = await postcss([tailwindcss({ base: srcDir })]).process(
      input,
      { from: join(srcDir, "app.css") },
    );
    // Earlier layers lose: base before components before utilities.
    expect(css).toMatch(/@layer theme, base, components, utilities;/);
    expect(layerOf(css, ".creem-base\\:p-6")).toBe("base");
    expect(layerOf(css, ".creem-base\\:text-foreground-placeholder")).toBe(
      "base",
    );
    expect(layerOf(css, ".creem-prose")).toBe("base");
    expect(layerOf(css, ".app-card")).toBe("components");
    expect(layerOf(css, ".p-2")).toBe("utilities");
  });
});
