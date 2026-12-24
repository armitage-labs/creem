// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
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
    expect(layerOf(css, ".creem-base\\:badge-primary-inverse")).toBe("base");
  });

  // Every default colour is a colour role, so the theme tokens reach it and an
  // app's palette never does.
  it("reads no Tailwind palette colour", () => {
    expect(readFileSync(creemBaseCssPath, "utf8")).not.toMatch(/--color-/);
  });

  it.each([
    "segment-group-item",
    "button-filled",
    "button-faded",
    "button-outline",
    "icon-button-sm",
    "icon-button-ghost-sm",
    "input-ghost",
    "dialog-action-danger",
  ])("rings %s with the focus ring token when focused", (name) => {
    const css = readFileSync(creemBaseCssPath, "utf8");
    const start = css.indexOf(`  .creem-base\\:${name} {`);
    expect(start, `${name} is defined`).toBeGreaterThan(-1);
    const rule = css.slice(start, css.indexOf("\n  }\n", start));
    expect(rule).toMatch(
      /&(?::focus-visible|\[data-focus-visible\]) \{\s*outline: var\(--et-focus-ring-width\) solid var\(--et-color-focus-ring\);\s*outline-offset: (?:2px|0);/,
    );
    expect(rule).toContain("outline-color: var(--et-color-focus-ring-dark);");
  });

  it("follows a class-based dark variant, prose included", async () => {
    const input = [
      '@import "tailwindcss";',
      '@import "./library.css";',
      "@custom-variant dark (&:where(.dark, .dark *));",
    ].join("\n");
    const { css } = await postcss([tailwindcss({ base: srcDir })]).process(
      input,
      { from: join(srcDir, "app-class-dark.css") },
    );
    // No default reads the OS colour scheme, so a light device shows an
    // app's dark page in dark colours throughout.
    expect(css).not.toContain("prefers-color-scheme");
    const prose = css.slice(css.indexOf(".creem-prose {"));
    expect(prose).toMatch(/&:where\(\.dark, \.dark \*\) \{\s*blockquote \{/);
    expect(prose).toMatch(
      /a:focus-visible \{\s*outline: var\(--et-focus-ring-width\) solid var\(--et-color-focus-ring\);/,
    );
    expect(prose).toContain("outline-color: var(--et-color-focus-ring-dark);");
  });

  it("keeps the segment's focus ring inside the selector's track", () => {
    const css = readFileSync(creemBaseCssPath, "utf8");
    const start = css.indexOf("  .creem-base\\:segment-group-item {");
    const rule = css.slice(start, css.indexOf("\n  }\n", start));
    // The track's padding is 2 px, so a 2 px ring at no offset stays inside it.
    expect(rule).toMatch(
      /\[data-focus-visible\] \{\s*outline: var\(--et-focus-ring-width\) solid [^;]+;\s*outline-offset: 0;/,
    );
    const track = css.slice(css.indexOf("  .creem-base\\:segment-group {"));
    expect(track).toMatch(/^[^}]*padding: 2px;/);
  });

  // Every ring the package draws takes its width from the token, so an app
  // that sets --et-focus-ring-width changes them all.
  it("draws every focus ring at the width token", () => {
    // The generated sheet, and every component stylesheet, including the
    // utilities the widgets don't render today (such as `creem-link-inline`).
    const components = join(srcDir, "design-system/components");
    const sources = [
      readFileSync(creemBaseCssPath, "utf8"),
      ...readdirSync(components)
        .filter((file) => file.endsWith(".css"))
        .map((file) => readFileSync(join(components, file), "utf8")),
    ];
    const outlines = sources.flatMap((css) =>
      [...css.matchAll(/\boutline:\s*([^;]+);/g)]
        .map((match) => match[1].trim())
        .filter((value) => value !== "none"),
    );
    expect(outlines.length).toBeGreaterThan(0);
    for (const value of outlines) {
      expect(value).toMatch(/^var\(--et-focus-ring-width\) solid /);
    }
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

  // An app's own classes can have the generic names the package's utilities
  // had, such as a design system's `dialog-content` or `button-filled`. The
  // stylesheet's utilities carry the `creem-` prefix, so those classes get no
  // rule from the package.
  it("leaves an app's classes of generic names alone", async () => {
    const designSystem = join(srcDir, "design-system");
    const utilities = readdirSync(designSystem, { recursive: true })
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) => [
        ...readFileSync(join(designSystem, file), "utf8").matchAll(
          /^@utility ([\w-]+)/gm,
        ),
      ])
      .map((match) => match[1]);
    expect(utilities.length).toBeGreaterThan(0);
    for (const name of utilities) expect(name).toMatch(/^creem-/);

    const generic = utilities.map((name) => name.replace(/^creem-/, ""));
    const input = [
      '@import "tailwindcss";',
      '@import "./library.css";',
      `@source inline(${JSON.stringify(generic.join(" "))});`,
    ].join("\n");
    const { css } = await postcss([tailwindcss({ base: srcDir })]).process(
      input,
      { from: join(srcDir, "app.css") },
    );
    for (const name of generic) {
      expect(css, name).not.toMatch(new RegExp(`^\\s*\\.${name} \\{`, "m"));
    }
  });
});
