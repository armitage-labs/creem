import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineCatalog } from "../src/catalog";
import { readCatalogText, resolveCatalogPath } from "../src/lib/catalog/load";
import { CliError } from "../src/lib/errors";
import { fakeCreem } from "./migrate-fixtures";
import { harness } from "./helpers";

/**
 * ENG-4670: the catalog file may be a TypeScript or JavaScript module whose
 * default export is the object `creem.catalog.json` holds.
 */

const CATALOG = {
  version: 1,
  products: [
    {
      external_id: "pro",
      name: "Pro",
      description: "Pro plan",
      price: 1000,
      currency: "EUR",
      billing_type: "onetime",
    },
  ],
};

describe("a catalog module", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "creem-catalog-module-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, source: string) => {
    const path = join(dir, name);
    writeFileSync(path, source);
    return path;
  };
  const refusal = async (run: () => unknown): Promise<CliError> => {
    try {
      await run();
    } catch (error) {
      if (error instanceof CliError) return error;
      throw error;
    }
    throw new Error("Expected a CliError.");
  };

  it("defineCatalog returns the catalog as it is", () => {
    const catalog = { version: 1 as const, products: [] };
    expect(defineCatalog(catalog)).toBe(catalog);
  });

  it("the types flag a misspelt field, a missing key and a camelCase field", () => {
    const fixture = resolve(__dirname, "types/catalog.types.ts");
    const program = ts.createProgram([fixture], {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.Node16,
      moduleResolution: ts.ModuleResolutionKind.Node16,
    });
    const problems = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    // An unused @ts-expect-error is a diagnostic, so none means each mistake was flagged.
    expect(problems).toEqual([]);
  }, 60_000);

  it("reads a module's default export as the JSON text of the catalog", async () => {
    const path = write("creem.catalog.mjs", `export default ${JSON.stringify(CATALOG)};`);
    expect(JSON.parse(await readCatalogText(path))).toEqual(CATALOG);
  });

  it("reads a TypeScript module, with shared values and types", async () => {
    const path = write(
      "creem.catalog.ts",
      `const base: { currency: string; billing_type: string } = { currency: "EUR", billing_type: "onetime" };
       const plan = (key: string, price: number) => ({ ...base, external_id: key, name: key, price });
       export default { version: 1, products: [plan("pro", 1000), plan("team", 3000)] };`,
    );
    const catalog = JSON.parse(await readCatalogText(path));
    expect(catalog.products.map((p: { external_id: string }) => p.external_id)).toEqual([
      "pro",
      "team",
    ]);
  });

  it("awaits a promise as the default export", async () => {
    const path = write(
      "creem.catalog.mjs",
      `export default Promise.resolve(${JSON.stringify(CATALOG)});`,
    );
    expect(JSON.parse(await readCatalogText(path))).toEqual(CATALOG);
  });

  it("refuses a module that throws, with its error", async () => {
    const path = write("creem.catalog.mjs", `throw new Error("no prices today");`);
    const error = await refusal(() => readCatalogText(path));
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain("no prices today");
    expect(error.message).toContain("Nothing was sent");
  });

  it("refuses a module without a catalog as its default export", async () => {
    const path = write("creem.catalog.mjs", `export const catalog = {};`);
    const error = await refusal(() => readCatalogText(path));
    expect(error.message).toContain("no catalog as its default export");
  });

  it("finds the one catalog file of a directory, JSON or module", () => {
    write("creem.catalog.ts", "export default {};");
    expect(resolveCatalogPath(undefined, dir)).toBe(join(dir, "creem.catalog.ts"));
  });

  it("refuses to pick between two catalog files", async () => {
    write("creem.catalog.ts", "export default {};");
    write("creem.catalog.json", "{}");
    const error = await refusal(() => resolveCatalogPath(undefined, dir));
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain("creem.catalog.json, creem.catalog.ts");
    expect(resolveCatalogPath("creem.catalog.json", dir)).toBe(join(dir, "creem.catalog.json"));
  });

  it("says how to start when there is no catalog file", async () => {
    const error = await refusal(() => resolveCatalogPath(undefined, dir));
    expect(error.suggestion).toContain("creem catalog init");
  });

  describe("in the commands", () => {
    async function cli() {
      const creem = fakeCreem();
      vi.spyOn(creem.client.catalog, "getRevision").mockImplementation(async () => ({
        revision: JSON.stringify(creem.state),
      }));
      const h = harness(creem.client);
      return { creem, run: h.run };
    }

    it("validate reports a module as it reports the same JSON file", async () => {
      const { run } = await cli();
      const json = write("a.json", JSON.stringify(CATALOG));
      const module = write("b.mjs", `export default ${JSON.stringify(CATALOG)};`);
      const fromJson = JSON.parse(
        (await run(["catalog", "validate", "--file", json, "--json"])).stdout,
      );
      const fromModule = await run(["catalog", "validate", "--file", module, "--json"]);
      expect(fromModule.code).toBe(0);
      expect({ ...JSON.parse(fromModule.stdout), file: "" }).toEqual({ ...fromJson, file: "" });
      expect(fromJson.items).toEqual([expect.objectContaining({ key: "pro", action: "create" })]);
    });

    it("apply writes a module's entries", async () => {
      const { creem, run } = await cli();
      const module = write("creem.catalog.mjs", `export default ${JSON.stringify(CATALOG)};`);
      const result = await run(["catalog", "apply", "--file", module, "--yes", "--json"]);
      expect(result.code, result.stderr).toBe(0);
      expect(creem.state.products.map((p: { external_id?: unknown }) => p.external_id)).toEqual([
        "pro",
      ]);
    });

    it("refuses a module whose export is not a valid catalog before any request", async () => {
      const { creem, run } = await cli();
      const module = write(
        "bad.mjs",
        `export default { version: 1, products: [{ name: "Pro", pirce: 5 }] };`,
      );
      const result = await run(["catalog", "validate", "--file", module]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("products[0].external_id");
      expect(creem.calls).toEqual([]);
    });

    it("init does not write a module", async () => {
      const { creem, run } = await cli();
      const result = await run(["catalog", "init", "--file", join(dir, "creem.catalog.ts")]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("init writes JSON or YAML");
      expect(creem.calls).toEqual([]);
    });
  });
});
