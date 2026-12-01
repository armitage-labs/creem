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
});
