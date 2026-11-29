import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ApiResolver } from "./index.js";

// The docs aren't type-checked, so this keeps their resolver examples on the
// one shape `ApiResolver` accepts: its context has only `runQuery`, so the
// identity comes from an internal query (`ctx.auth` lives in that query).

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

const convexDocs = path("../../../../docs/code/sdks/convex/");
const sources = [
  path("../../README.md"),
  path("../../convex/README.md"),
  path("./index.ts"),
  ...readdirSync(convexDocs)
    .filter((file) => file.endsWith(".mdx"))
    .map((file) => convexDocs + file),
];

/** Every `… : ApiResolver = …;` definition in a source, as written. */
function resolverDefinitions(source: string): string[] {
  // JSDoc examples: drop the leading ` * ` so the code reads as code.
  const text = source.replace(/^\s*\* ?/gm, "");
  const definitions: string[] = [];
  const marker = /:\s*ApiResolver\s*=/g;
  for (let match = marker.exec(text); match; match = marker.exec(text)) {
    let depth = 0;
    let end = match.index;
    for (; end < text.length; end++) {
      const char = text[end];
      if ("({[".includes(char)) depth++;
      else if (")}]".includes(char)) depth--;
      else if (char === ";" && depth === 0) break;
    }
    definitions.push(text.slice(match.index, end + 1));
  }
  return definitions;
}

describe("resolver examples in the docs", () => {
  const examples = sources.flatMap((file) =>
    resolverDefinitions(readFileSync(file, "utf8")).map(
      (code) => [file.split("/packages/")[1], code] as const,
    ),
  );

  it("finds the examples", () => {
    // README, the example backend's README, the JSDoc, and the Quickstart,
    // Integration, Concepts and Advanced pages.
    expect(examples.length).toBeGreaterThanOrEqual(7);
  });

  it.each(examples)("%s reads the identity through ctx.runQuery", (_, code) => {
    expect(code).toMatch(/\bctx\.runQuery\(/);
    expect(code).not.toMatch(/ctx\.auth\b/);
  });

  it("matches what ApiResolver accepts", () => {
    const resolve: ApiResolver = async (ctx) => {
      // @ts-expect-error - a resolver's context has only `runQuery`
      await ctx.auth.getUserIdentity();
      return null;
    };
    expect(resolve).toBeTypeOf("function");
  });
});
