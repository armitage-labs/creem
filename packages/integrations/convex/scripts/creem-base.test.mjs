// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { describe, expect, it } from "vitest";
import {
  creemBaseCssPath,
  findCreemBaseClasses,
  generateCreemBaseCss,
} from "./creem-base.mjs";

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

  it("finds every creem-base: class between delimiters", () => {
    expect(
      findCreemBaseClasses(
        '"creem-base:p-6 sm:creem-base:grid-cols-2" `creem-base:` ' +
          "has-[[data-part=x]]:creem-base:min-h-8}",
      ),
    ).toEqual([
      "creem-base:p-6",
      "sm:creem-base:grid-cols-2",
      "has-[[data-part=x]]:creem-base:min-h-8",
    ]);
  });

  it("scans adversarial input in linear time", () => {
    const input = "has-[" + "]]:has-[".repeat(50000) + "creem-base:x";
    const started = performance.now();
    expect(findCreemBaseClasses(input)).toEqual([input]);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it.each([
    "--color-blue-*: initial; --color-zinc-*: initial;",
    "--color-*: initial;",
    // A reset of every namespace also drops the breakpoints, which the
    // design system's type styles use, so it fails on main already.
    "--color-*: initial; --radius-*: initial; --text-*: initial; --font-weight-*: initial;",
  ])("builds in an app whose theme resets %s", async (reset) => {
    const input = [
      '@import "tailwindcss";',
      '@import "./library.css";',
      `@theme { ${reset} }`,
    ].join("\n");
    const { css } = await postcss([tailwindcss({ base: srcDir })]).process(
      input,
      { from: join(srcDir, "app.css") },
    );
    // The default keeps Tailwind's value as a fallback.
    expect(layerOf(css, ".creem-base\\:bg-blue-950")).toBe("base");
    expect(css).toContain("var(--color-blue-950, oklch(");
  });

  it("takes the app's breakpoints", async () => {
    const input = [
      '@import "tailwindcss";',
      '@import "./library.css";',
      "@theme { --breakpoint-sm: 60rem; }",
    ].join("\n");
    const { css } = await postcss([tailwindcss({ base: srcDir })]).process(
      input,
      { from: join(srcDir, "app.css") },
    );
    expect(css).toMatch(
      /\.sm\\:creem-base\\:grid-cols-2\s*\{\s*@media \(width >= 60rem\)/,
    );
  });

  it("puts the defaults below an app's components and utilities", async () => {
    const input = [
      '@import "tailwindcss";',
      '@import "./library.css";',
      '@source inline("p-2");',
      "@layer components { .app-card { padding: 2px; } }",
      "@layer base { .app-base { padding: 3px; } }",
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
    // An app's own base rule follows the defaults in the same layer, so a
    // class of the app's wins there too. (A sub-layer for the defaults would
    // also put them below Tailwind's preflight, which sits in `base` itself.)
    expect(layerOf(css, ".app-base")).toBe("base");
    // A `:has()` condition adds no specificity, so an app's later class in
    // the same layer wins over that default too.
    expect(css).toMatch(/creem-base\\:min-h-[^{]*\{\s*&:where\(:has\(/);
    expect(css.indexOf(".app-base")).toBeGreaterThan(
      css.indexOf(".creem-base\\:p-6"),
    );
  });
});
