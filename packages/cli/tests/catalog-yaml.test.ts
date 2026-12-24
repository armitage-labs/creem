import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CATALOG_SCHEMA_URL,
  serializeCatalogYaml,
  type CatalogFile,
} from "../src/lib/catalog/file";
import { parseCatalogFile } from "../src/lib/catalog/file-plan";
import { readCatalogText, resolveCatalogPath } from "../src/lib/catalog/load";
import { CliError } from "../src/lib/errors";
import { fakeCreem } from "./migrate-fixtures";
import { harness } from "./helpers";

/**
 * ENG-4671: the catalog file may be YAML. It holds the object
 * `creem.catalog.json` holds, `init` writes it, and it goes through the same
 * checks.
 */

// Strings a YAML reader could take for a boolean, a number, a date or a comment.
const FILE: CatalogFile = {
  $schema: CATALOG_SCHEMA_URL,
  version: 1,
  meters: [{ external_id: "api-calls", name: "no", event_name: "api.call" }],
  products: [
    {
      external_id: "007",
      name: "Pro: the plan # one",
      description: "First line\nSecond line\n",
      price: 1000,
      currency: "EUR",
      billing_type: "onetime",
      metadata: { launched: "2026-01-01", ratio: "1e3", on: "yes", empty: "", none: null },
    },
  ],
  product_groups: [],
  discounts: [],
};

describe("a YAML catalog file", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "creem-catalog-yaml-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, text: string) => {
    const path = join(dir, name);
    writeFileSync(path, text);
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

  it("reads back what it wrote, value for value", async () => {
    const path = write("creem.catalog.yaml", serializeCatalogYaml(FILE));
    const { $schema: _schema, ...catalog } = FILE;
    expect(JSON.parse(await readCatalogText(path))).toEqual(catalog);
    expect(() => parseCatalogFile(JSON.stringify(catalog))).not.toThrow();
  });

  it("names the schema in the comment YAML editors read, not in a key", () => {
    const text = serializeCatalogYaml(FILE);
    expect(text.split("\n")[0]).toBe(`# yaml-language-server: $schema=${CATALOG_SCHEMA_URL}`);
    expect(text).not.toContain("$schema:");
  });

  it("keeps a date as the string it was written as", async () => {
    const path = write(
      "c.yaml",
      "version: 1\nproducts:\n  - external_id: a\n    name: 2026-01-01\n",
    );
    expect(JSON.parse(await readCatalogText(path)).products[0].name).toBe("2026-01-01");
  });

  it("expands an anchor into plain data", async () => {
    const path = write(
      "c.yml",
      "version: 1\nproducts:\n  - &base\n    external_id: a\n    name: A\n  - *base\n",
    );
    const { products } = JSON.parse(await readCatalogText(path));
    expect(products[1]).toEqual(products[0]);
  });

  it("refuses a syntax error with its line", async () => {
    const path = write("c.yaml", "version: 1\nproducts:\n  - external_id: [a\n");
    const error = await refusal(() => readCatalogText(path));
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain("is not valid YAML. Nothing was sent.");
    expect(error.message).toMatch(/line \d/);
  });

  it("refuses a key written twice in one entry", async () => {
    const path = write(
      "c.yaml",
      "version: 1\nproducts:\n  - external_id: a\n    price: 1\n    price: 2\n",
    );
    const error = await refusal(() => readCatalogText(path));
    expect(error.message).toContain("Map keys must be unique");
  });

  it("refuses an alias that contains itself", async () => {
    const path = write("c.yaml", "version: 1\nproducts: &p\n  - *p\n");
    const error = await refusal(() => readCatalogText(path));
    expect(error.message).toContain("is not valid YAML");
  });

  it("is found without --file, and two catalog files is still an error", async () => {
    write("creem.catalog.yml", "version: 1\n");
    expect(resolveCatalogPath(undefined, dir)).toBe(join(dir, "creem.catalog.yml"));
    write("creem.catalog.json", "{}");
    const error = await refusal(() => resolveCatalogPath(undefined, dir));
    expect(error.message).toContain("creem.catalog.json, creem.catalog.yml");
  });

  describe("in the commands", () => {
    const cli = () => {
      const creem = fakeCreem();
      vi.spyOn(creem.client.catalog, "getRevision").mockImplementation(async () => ({
        revision: JSON.stringify(creem.state),
      }));
      return { creem, run: harness(creem.client).run };
    };
    const YAML = `# Prices are in cents.
version: 1
products:
  - external_id: pro
    name: Pro
    description: Pro plan
    price: 1000 # ten euros
    currency: EUR
    billing_type: onetime
`;

    it("validate reports YAML as it reports the same JSON", async () => {
      const { run } = cli();
      const yaml = write("a.yaml", YAML);
      const json = write("a.json", await readCatalogText(yaml));
      const fromJson = JSON.parse(
        (await run(["catalog", "validate", "--file", json, "--json"])).stdout,
      );
      const fromYaml = await run(["catalog", "validate", "--file", yaml, "--json"]);
      expect(fromYaml.code, fromYaml.stderr).toBe(0);
      expect({ ...JSON.parse(fromYaml.stdout), file: "" }).toEqual({ ...fromJson, file: "" });
      expect(fromJson.items).toEqual([expect.objectContaining({ key: "pro", action: "create" })]);
    });

    it("apply writes the entries, then init writes them back as YAML that validate finds unchanged", async () => {
      const { creem, run } = cli();
      const applied = await run([
        "catalog",
        "apply",
        "--file",
        write("a.yaml", YAML),
        "--yes",
        "--json",
      ]);
      expect(applied.code, applied.stderr).toBe(0);
      expect(creem.state.products).toHaveLength(1);

      const out = join(dir, "creem.catalog.yaml");
      const init = await run(["catalog", "init", "--file", out]);
      expect(init.code, init.stderr).toBe(0);
      expect(readFileSync(out, "utf8")).toMatch(/^# yaml-language-server: \$schema=/);
      const report = JSON.parse(
        (await run(["catalog", "validate", "--file", out, "--json"])).stdout,
      );
      expect(report.summary).toMatchObject({ create: 0, update: 0, unchanged: 1, failed: 0 });
    });

    it("refuses an entry with a misspelt field before any request", async () => {
      const { creem, run } = cli();
      const path = write(
        "bad.yaml",
        "version: 1\nproducts:\n  - external_id: pro\n    name: Pro\n    pirce: 5\n",
      );
      const result = await run(["catalog", "validate", "--file", path]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("products[0].pirce");
      expect(creem.calls).toEqual([]);
    });
  });
});
