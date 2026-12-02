// @vitest-environment node
// The theme tokens the docs list as public from 0.8.0. Renaming or dropping
// one breaks apps that set it, so it fails here first.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const designSystem = new URL("../src/design-system/", import.meta.url);
const defined = new Set(
  ["colors/utilities.css", "typography/utilities.css", "rounded/utilities.css"]
    .map((file) => readFileSync(new URL(file, designSystem), "utf8"))
    .flatMap((css) => [...css.matchAll(/^\s*(--et-[\w-]+):/gm)])
    .map((match) => match[1]),
);

const colors = readFileSync(
  new URL("colors/utilities.css", designSystem),
  "utf8",
);
/**
 * The `oklch()` value a colour token is defined with, following a token
 * defined as another one (`var(--et-color-…)`).
 */
const oklchOf = (token) => {
  const match = colors.match(
    new RegExp(
      `${token}:\\s*(?:var\\(\\s*(--[\\w-]+)\\s*\\)|oklch\\(\\s*([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)\\s*\\))`,
    ),
  );
  if (!match) throw new Error(`${token} is not an oklch() value`);
  return match[1] ? oklchOf(match[1]) : match.slice(2).map(Number);
};

/**
 * The linear sRGB channels of an `oklch()` value, clipped to the sRGB gamut
 * as a browser shows it. Kept at full precision: rounding to 8 bits first can
 * lift a pair just below a threshold over it.
 */
const linearSrgbOf = ([lightness, chroma, hue]) => {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
};

/**
 * `colour` at `alpha` over `backdrop`, both linear sRGB, blended as a browser
 * does: in gamma-encoded sRGB.
 */
const over = (colour, alpha, backdrop) => {
  const encode = (c) =>
    c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  const decode = (c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return colour.map((channel, index) =>
    decode(alpha * encode(channel) + (1 - alpha) * encode(backdrop[index])),
  );
};

/** WCAG 2 contrast ratio of two colours given as linear sRGB. */
const contrast = (first, second) => {
  const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const [light, dark] = [luminance(first), luminance(second)].sort(
    (x, y) => y - x,
  );
  return (light + 0.05) / (dark + 0.05);
};

const roles = [
  "surface-base",
  "surface-subtle",
  "surface-elevated",
  "surface-tonal",
  "surface-filled",
  "surface-inverse",
  "border-subtle",
  "border-default",
  "foreground-default",
  "foreground-muted",
  "foreground-placeholder",
  "foreground-on-filled",
  "foreground-on-tonal",
  "foreground-on-inverse-primary",
  "foreground-on-inverse-secondary",
];
const colourRoles = [
  ...roles,
  "surface-backdrop",
  "focus-ring",
  ...["primary", "success", "warning", "error"].flatMap((intent) =>
    roles.map((role) => `${intent}-${role}`),
  ),
];

describe("public theme tokens", () => {
  it("defines every colour role with its dark twin", () => {
    for (const role of colourRoles) {
      expect(defined).toContain(`--et-color-${role}`);
      expect(defined).toContain(`--et-color-${role}-dark`);
    }
  });

  // The filled badge ("Recommended") sets about 11 px text on the primary
  // fill, so WCAG AA asks 4.5:1 of the pair in both modes.
  it.each(["", "-dark"])(
    "gives the filled badge's text 4.5:1 on its fill (%s)",
    (mode) => {
      const ratio = contrast(
        linearSrgbOf(oklchOf(`--et-color-primary-surface-filled${mode}`)),
        linearSrgbOf(oklchOf(`--et-color-primary-foreground-on-filled${mode}`)),
      );
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    },
  );

  // WCAG 2.2 (1.4.11, 2.4.7): the focus ring reaches 3:1 against every
  // surface an interactive part sits on (the card, the unit row and the page,
  // the selectors' track), and against the resting border it replaces.
  it.each(["", "-dark"])(
    "gives the focus ring 3:1 on the surfaces and the resting border (%s)",
    (mode) => {
      const ring = linearSrgbOf(oklchOf(`--et-color-focus-ring${mode}`));
      for (const role of [
        "surface-base",
        "surface-subtle",
        "surface-tonal",
        "border-default",
      ]) {
        const ratio = contrast(
          ring,
          linearSrgbOf(oklchOf(`--et-color-${role}${mode}`)),
        );
        expect(ratio, role).toBeGreaterThanOrEqual(3);
      }
    },
  );

  // A hovered Markdown link shows as its hover rule leaves it: at its
  // opacity, if the rule sets one, blended over the card. Its focus ring keeps
  // 3:1 there, and its text 4.5:1 in a quote, the faintest text it sits in.
  it.each(["", "-dark"])(
    "keeps a hovered Markdown link legible on the card (%s)",
    (mode) => {
      const prose = readFileSync(
        new URL("components/prose.css", designSystem),
        "utf8",
      );
      const hover = prose.match(/a:hover \{([^}]*)\}/)[1];
      const opacity = Number(hover.match(/opacity: ([\d.]+);/)?.[1] ?? 1);
      expect(prose).toMatch(
        /blockquote \{[^}]*color: var\(--et-color-foreground-muted\);/,
      );
      const card = linearSrgbOf(oklchOf(`--et-color-surface-base${mode}`));
      const ring = linearSrgbOf(oklchOf(`--et-color-focus-ring${mode}`));
      const quote = linearSrgbOf(oklchOf(`--et-color-foreground-muted${mode}`));
      expect(contrast(over(ring, opacity, card), card)).toBeGreaterThanOrEqual(
        3,
      );
      expect(contrast(over(quote, opacity, card), card)).toBeGreaterThanOrEqual(
        4.5,
      );
    },
  );

  // The interval selector's discount badge sets 12 px text on its fill.
  it.each([
    ["", "primary-surface-inverse", "primary-foreground-on-inverse-primary"],
    [
      "-dark",
      "primary-surface-elevated-dark",
      "primary-foreground-default-dark",
    ],
  ])(
    "gives the discount badge's text 4.5:1 on its fill (%s)",
    (_, fill, text) => {
      const ratio = contrast(
        linearSrgbOf(oklchOf(`--et-color-${fill}`)),
        linearSrgbOf(oklchOf(`--et-color-${text}`)),
      );
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("defines the typefaces, weights and radii", () => {
    for (const token of [
      "--et-typeface-brand",
      "--et-typeface-plain",
      "--et-font-weight-brand",
      "--et-font-weight-plain",
      "--et-radius-s",
      "--et-radius-m",
      "--et-radius-l",
      "--et-radius-xl",
      "--et-radius-full",
    ]) {
      expect(defined).toContain(token);
    }
  });

  it("defines the focus ring's width, 2 px by default", () => {
    expect(colors).toMatch(/--et-focus-ring-width:\s*2px;/);
  });
});
