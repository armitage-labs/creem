// Generates `src/creem-base.css`: one rule per `creem-base:` class the package
// renders, in the top-level `base` cascade layer.
//
// Tailwind emits a variant's rules inside `@layer utilities`, where they
// would beat an app's `@layer components` classes. Defining the classes here
// instead puts every default below an app's components, utilities and
// unlayered CSS. Run `node scripts/creem-base.mjs` after adding a class; a
// test fails while the file is out of date.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import * as prettier from "prettier";

const SOURCE_DIRS = ["core", "react", "svelte"];
const SOURCE_FILE = /\.(ts|tsx|svelte)$/;
const TEST_FILE = /\.test(-d)?\.|\.test\.svelte$/;
// A class with `creem-base:` among its variants, e.g. `creem-base:p-6`,
// `sm:creem-base:grid-cols-2` or `has-[[data-part=x]]:creem-base:min-h-8`:
// everything between the delimiters around a `creem-base:` with at least one
// character after it. A single scan, so its time stays linear.
const MARKER = "creem-base:";
const DELIMITER = /[\s"'`{}]/;

/** Every class with `creem-base:` among its variants in `text`. */
export const findCreemBaseClasses = (text) => {
  const classes = [];
  let at = text.indexOf(MARKER);
  while (at !== -1) {
    let start = at;
    while (start > 0 && !DELIMITER.test(text[start - 1])) start -= 1;
    let end = at + MARKER.length;
    while (end < text.length && !DELIMITER.test(text[end])) end += 1;
    if (end > at + MARKER.length) classes.push(text.slice(start, end));
    at = text.indexOf(MARKER, end);
  }
  return classes;
};

const sourceFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
      ? [path]
      : [];
  });

/** Escapes a class name for a CSS selector, as Tailwind does. */
const escapeClass = (name) =>
  name.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);

export const collectCreemBaseClasses = (srcDir) =>
  [
    ...new Set(
      SOURCE_DIRS.flatMap((dir) => sourceFiles(join(srcDir, dir))).flatMap(
        (file) => findCreemBaseClasses(readFileSync(file, "utf8")),
      ),
    ),
  ].sort();

/**
 * The package's own utilities. Their names start with `creem-`, so an app
 * class of a generic name, such as `dialog-content` or `button-filled`, never
 * picks one of them up.
 */
export const packageUtilities = (srcDir) => {
  const dir = join(srcDir, "design-system");
  return new Set(
    readdirSync(dir, { recursive: true })
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) => [
        ...readFileSync(join(dir, file), "utf8").matchAll(
          /^@utility (creem-[\w-]+)/gm,
        ),
      ])
      .map((match) => match[1]),
  );
};

/**
 * The utility whose rule a `creem-base:` class takes. The class names a
 * package utility without its `creem-` prefix, as it did before the prefix:
 * `creem-base:dialog-content` takes `creem-dialog-content`'s rule. Any other
 * utility is Tailwind's own, such as `creem-base:p-6` or
 * `sm:creem-base:grid-cols-2`.
 */
export const utilityOf = (name, own) => {
  const utility = name.replace(MARKER, "");
  // The utility follows the last variant's colon outside brackets.
  let depth = 0;
  let start = 0;
  for (let at = 0; at < utility.length; at += 1) {
    if (utility[at] === "[") depth += 1;
    else if (utility[at] === "]") depth -= 1;
    else if (utility[at] === ":" && depth === 0) start = at + 1;
  }
  const base = utility.slice(start);
  return own.has(`creem-${base}`)
    ? `${utility.slice(0, start)}creem-${base}`
    : utility;
};

const BREAKPOINTS = ["sm", "md", "lg", "xl", "2xl"];
const BREAKPOINT_VARIANTS = BREAKPOINTS.flatMap((name) => [
  name,
  `max-${name}`,
]);

/** Tailwind's CSS for the utilities, with the package's design system. */
const compileUtilities = async (srcDir, utilities) => {
  const input = [
    '@import "tailwindcss" source(none);',
    '@import "./design-system/index.css";',
    `@source inline(${JSON.stringify(utilities.join(" "))});`,
  ].join("\n");
  const { root } = await postcss([tailwindcss({ base: srcDir })]).process(
    input,
    { from: join(srcDir, "creem-base.order.css") },
  );
  return root;
};

/** Removes whitespace, so two spellings of one media query compare equal. */
const mediaKey = (params) => params.replace(/\s/g, "");

/**
 * The breakpoint variant (`sm`, `max-md`, ...) behind each media query
 * Tailwind emits for one, with the package's theme.
 */
const breakpointVariants = async (srcDir) => {
  const root = await compileUtilities(
    srcDir,
    BREAKPOINT_VARIANTS.map((variant) => `${variant}:flex`),
  );
  const variants = new Map();
  root.walkRules((rule) => {
    const variant = BREAKPOINT_VARIANTS.find(
      (name) => rule.selector === `.${escapeClass(`${name}:flex`)}`,
    );
    if (!variant) return;
    rule.walkAtRules("media", (media) =>
      variants.set(mediaKey(media.params), variant),
    );
  });
  return variants;
};

/**
 * The value each variable has without the app's theme: Tailwind's default
 * theme value, or a registered property's initial value. The package's own
 * `--et-*` tokens are defined by its stylesheet and need none.
 */
const variableDefaults = (root) => {
  const defaults = new Map();
  root.walkAtRules("layer", (layer) => {
    if (layer.params !== "theme") return;
    layer.walkDecls(/^--/, (decl) => defaults.set(decl.prop, decl.value));
  });
  root.walkAtRules("property", (property) => {
    property.walkDecls("initial-value", (decl) =>
      defaults.set(property.params.trim(), decl.value),
    );
  });
  return defaults;
};

/** Gives each `var()` without a fallback its default, where there is one. */
const withFallbacks = (value, defaults) =>
  value.replace(/var\((--[\w-]+)\)/g, (match, name) =>
    name.startsWith("--et-") || !defaults.has(name)
      ? match
      : `var(${name}, ${withFallbacks(defaults.get(name), defaults)})`,
  );

/**
 * The rule for one `creem-base:` class: Tailwind's rule for its utility, under
 * the class's own name, as plain CSS.
 *
 * - No `@apply`: an app whose theme drops a palette or a scale still builds.
 * - Every theme or Tailwind variable gets its default value as a fallback, so
 *   the class looks the same in such an app.
 * - The dark media query becomes `@variant dark`, so the app's own dark variant
 *   (a class or a media query) applies, as it did for the utility.
 * - A breakpoint's media query becomes its variant (`@variant md`), so it
 *   takes the app's breakpoints, as the utility did.
 * - A `:has()` condition sits in `:where()`, so the class keeps a single
 *   class's specificity and an app's later class in the same layer wins.
 */
const classRule = (name, utilityRule, defaults, breakpoints) => {
  const rule = utilityRule.clone({ selector: `.${escapeClass(name)}` });
  rule.walkAtRules("media", (media) => {
    const key = mediaKey(media.params);
    const variant =
      key === "(prefers-color-scheme:dark)" ? "dark" : breakpoints.get(key);
    if (variant) {
      media.replaceWith(
        postcss.atRule({
          name: "variant",
          params: variant,
          nodes: media.nodes,
        }),
      );
    }
  });
  rule.walkRules((nested) => {
    nested.selector = nested.selector.replace(
      /&:has\((.*)\)$/,
      "&:where(:has($1))",
    );
  });
  rule.walkDecls((decl) => {
    decl.value = withFallbacks(decl.value, defaults);
  });
  return rule;
};

export const generateCreemBaseCss = async (srcDir) => {
  const classes = collectCreemBaseClasses(srcDir);
  const own = packageUtilities(srcDir);
  const utilities = classes.map((name) => utilityOf(name, own));
  const root = await compileUtilities(srcDir, utilities);
  const defaults = variableDefaults(root);
  const breakpoints = await breakpointVariants(srcDir);
  const utilityRules = new Map();
  let position = 0;
  root.walkAtRules("layer", (layer) => {
    if (layer.params !== "utilities") return;
    layer.each((node) => {
      if (node.type === "rule")
        utilityRules.set(node.selector, { node, at: position++ });
    });
  });
  // In Tailwind's order, so two defaults on one element (such as a type style
  // and a text colour) resolve as they did when Tailwind emitted them.
  const ordered = classes
    .map((name, index) => {
      const found = utilityRules.get(`.${escapeClass(utilities[index])}`);
      if (!found) throw new Error(`Tailwind emitted no ${utilities[index]}`);
      return { name, ...found };
    })
    .sort((a, b) => a.at - b.at);
  const layer = postcss.atRule({ name: "layer", params: "base" });
  for (const { name, node } of ordered) {
    layer.append(classRule(name, node, defaults, breakpoints));
  }
  const css = [
    "/* Generated by scripts/creem-base.mjs from the package source. Do not edit. */",
    "",
    layer.toString(),
    "",
  ].join("\n");
  return prettier.format(css, { parser: "css" });
};

const srcDir = fileURLToPath(new URL("../src", import.meta.url));
export const creemBaseCssPath = join(srcDir, "creem-base.css");

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(creemBaseCssPath, await generateCreemBaseCss(srcDir));
  console.log(`wrote ${relative(process.cwd(), creemBaseCssPath)}`);
}
