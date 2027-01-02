import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCatalogFile } from "../src/lib/catalog/file-plan";
import { MIGRATION_EXIT_CODES } from "../src/lib/migration/report";
import { harness } from "./helpers";
import { fakeCreem, type CreemCall } from "./migrate-fixtures";

/**
 * ENG-4651: `creem catalog apply` writes the entries of a catalog file that
 * are new or changed, after validate's check. It writes nothing when the check
 * refuses an entry, or when the catalog changed between the check and the
 * first write.
 */

type Json = Record<string, unknown>;

const product = (key: string, fields: Json = {}): Json => ({
  external_id: key,
  name: key,
  description: `${key} plan`,
  price: 1000,
  currency: "EUR",
  billing_type: "onetime",
  ...fields,
});

/** What the store holds before each test: two keyed products. */
const STORED: Json = { version: 1, products: [product("starter"), product("pro")] };

/** `starter` as stored, `pro` with a new price, and a new meter, product, group and discount. */
const FILE: Json = {
  version: 1,
  meters: [
    {
      external_id: "api-calls",
      name: "API calls",
      event_name: "api.call",
      aggregation: "count",
      unit_label: "call",
    },
  ],
  products: [product("starter"), product("pro", { price: 2000 }), product("team")],
  product_groups: [
    {
      external_id: "plans",
      name: "Plans",
      products: [{ external_id: "starter" }, { external_id: "pro" }, { external_id: "team" }],
    },
  ],
  discounts: [
    {
      external_id: "launch",
      name: "Launch",
      code: "LAUNCH",
      type: "percentage",
      percentage: 20,
      duration: "once",
      applies_to_product_external_ids: ["team"],
    },
  ],
};

const describeWrite = (call: CreemCall) => `${call.method} ${call.path} ${call.body?.external_id}`;
const isWriteOf = (key: string) => (call: CreemCall) =>
  call.method === "POST" && !call.dryRun && call.body?.external_id === key;

describe("creem catalog apply", () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "creem-catalog-apply-"));
    path = join(dir, "creem.catalog.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A CLI on a fake store that holds `stored`, with `file` on disk. */
  async function cli(file: Json = FILE, options: { isTTY?: boolean; confirm?: boolean } = {}) {
    const creem = fakeCreem();
    const stored = parseCatalogFile(JSON.stringify(STORED));
    for (const createProductRequestEntity of stored.products ?? [])
      await creem.client.products.create({ createProductRequestEntity });
    creem.calls.length = 0;
    // Like the API: the revision changes with any write, and with nothing else.
    const getRevision = vi
      .spyOn(creem.client.catalog, "getRevision")
      .mockImplementation(async () => ({ revision: JSON.stringify(creem.state) }));
    const confirm = vi.fn(async () => options.confirm ?? false);
    const h = harness(creem.client, { isTTY: options.isTTY ?? false, confirm });
    writeFileSync(path, JSON.stringify(file));
    const apply = (...flags: string[]) => h.run(["catalog", "apply", "--file", path, ...flags]);
    return { creem, apply, confirm, getRevision };
  }

  it("writes the new and the changed entries in dependency order, and reports them", async () => {
    const { creem, apply } = await cli();
    const result = await apply("--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.ok);
    expect(creem.writes().map(describeWrite)).toEqual([
      "POST /v1/meters api-calls",
      "POST /v1/products pro",
      "POST /v1/products team",
      "POST /v1/product-groups plans",
      "POST /v1/discounts launch",
    ]);
    expect(creem.state.products.find((p) => p.external_id === "pro")?.price).toBe(2000);
    expect(creem.state.productGroups[0].products).toHaveLength(3);
    expect(creem.state.discounts[0].applies_to_products).toEqual([
      creem.state.products.find((p) => p.external_id === "team")?.id,
    ]);
    expect(result.stdout).toContain(`Applied ${path} to the test store`);
    expect(result.stdout).toContain("Create 4 · Update 1 · Unchanged 1");
    expect(result.stdout).not.toContain("FAILED");
  });

  it("does not send an entry the check answers unchanged", async () => {
    const { creem, apply } = await cli();
    await apply("--yes");
    expect(creem.writes().some(isWriteOf("starter"))).toBe(false);
    // Checked once (in validate's batch), never dry-run for a write.
    expect(creem.dryRuns().some((c) => c.body?.external_id === "starter")).toBe(false);
  });

  it("reads the revision before the check and again right before the first write", async () => {
    const { creem, apply, getRevision } = await cli();
    const seen: string[] = [];
    getRevision.mockImplementation(async () => {
      seen.push(`${creem.calls.length} requests, ${creem.writes().length} writes`);
      return { revision: "same" };
    });
    expect((await apply("--yes")).code).toBe(0);
    // No request before the first read; the whole check, and no write, before the second.
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe("0 requests, 0 writes");
    expect(seen[1]).toMatch(/^[1-9]\d* requests, 0 writes$/);
  });

  it("prints the report as JSON with --json --yes", async () => {
    const { apply } = await cli();
    const result = await apply("--json", "--yes");
    expect(result.code).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report).toMatchObject({ file: path, environment: "test", mode: "apply" });
    expect(report.summary).toMatchObject({ create: 4, update: 1, unchanged: 1, failed: 0 });
    expect(report.items.map((i: Json) => [i.key, i.action, i.status])).toEqual([
      ["api-calls", "create", "done"],
      ["starter", "unchanged", null],
      ["pro", "update", "done"],
      ["team", "create", "done"],
      ["plans", "create", "done"],
      ["launch", "create", "done"],
    ]);
  });

  it("writes nothing when the check refuses an entry, and exits 8", async () => {
    const { creem, apply, getRevision } = await cli();
    creem.refuse("pro", 409, "price_locked", "The price can't change.");
    const result = await apply("--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.validationFailed);
    expect(creem.writes()).toEqual([]);
    expect(result.stdout).toContain("REFUSED by Creem");
    expect(result.stdout).toContain("price_locked");
    expect(result.stdout).toContain("Nothing was written.");
    expect(result.stderr).toContain("nothing was written");
    // Refused before the write: the revision is not read a second time.
    expect(getRevision).toHaveBeenCalledTimes(1);
  });

  it("counts a missing-reference refusal in summary.failed and writes nothing", async () => {
    const file = {
      version: 1,
      product_groups: [
        {
          external_id: "plans",
          name: "Plans",
          products: [{ external_id: "starter" }, { id: "prod_gone" }],
        },
      ],
    };
    const { creem, apply, getRevision } = await cli(file);
    const json = await apply("--json", "--yes");
    expect(json.code).toBe(MIGRATION_EXIT_CODES.validationFailed);
    expect(creem.writes()).toEqual([]);
    expect(getRevision).toHaveBeenCalledTimes(1);
    const report = JSON.parse(json.stdout);
    expect(report.summary).toMatchObject({
      create: 1,
      update: 0,
      unchanged: 0,
      failed: 1,
      warnings: 1,
    });
    expect(report.items[0]).toMatchObject({
      key: "plans",
      status: "failed",
      error: {
        code: "reference_not_found",
        message: expect.stringContaining("products prod_gone"),
      },
    });
    const table = await apply("--yes");
    expect(table.code).toBe(MIGRATION_EXIT_CODES.validationFailed);
    expect(table.stdout).toContain("Failed 1");
    expect(creem.writes()).toEqual([]);
  });

  it("writes nothing when the catalog changed between the check and the first write", async () => {
    const { creem, apply, getRevision } = await cli();
    getRevision
      .mockResolvedValueOnce({ revision: "before" })
      .mockResolvedValueOnce({ revision: "after" });
    const result = await apply("--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.unexpected);
    expect(creem.writes()).toEqual([]);
    expect(result.stderr).toContain("changed since the check");
    expect(result.stderr).toContain("Run the command again");
  });

  it("requires --yes without a terminal: nothing is written, exit 2", async () => {
    const { creem, apply, confirm } = await cli();
    const result = await apply();
    expect(result.code).toBe(MIGRATION_EXIT_CODES.usage);
    expect(creem.writes()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(result.stderr).toContain("--yes");
    // It still shows what the apply would write.
    expect(result.stdout).toContain("Create 4 · Update 1 · Unchanged 1");
  });

  it("requires --yes with --json even in a terminal, and never asks", async () => {
    const { creem, apply, confirm } = await cli(FILE, { isTTY: true, confirm: true });
    const result = await apply("--json");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.usage);
    expect(creem.writes()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(JSON.parse(result.stdout)).toMatchObject({ mode: "validate" });
  });

  it("asks once in a terminal, naming the environment and the counts", async () => {
    const { creem, apply, confirm } = await cli(FILE, { isTTY: true, confirm: true });
    const result = await apply();
    expect(result.code).toBe(0);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`Apply ${path} to the TEST store: create 4, update 1?`);
    expect(creem.writes()).toHaveLength(5);
  });

  it("writes nothing when the question is declined", async () => {
    const { creem, apply, getRevision } = await cli(FILE, { isTTY: true, confirm: false });
    const result = await apply();
    expect(result.code).toBe(MIGRATION_EXIT_CODES.usage);
    expect(creem.writes()).toEqual([]);
    expect(getRevision).toHaveBeenCalledTimes(1);
  });

  it("writes nothing and asks nothing when every entry is unchanged", async () => {
    const { creem, apply, confirm } = await cli(STORED, { isTTY: true, confirm: true });
    const result = await apply();
    expect(result.code).toBe(0);
    expect(creem.writes()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(result.stdout).toContain("nothing to write");
    // Without a terminal and without --yes too: there is nothing to confirm.
    const scripted = await cli(STORED);
    expect((await scripted.apply()).code).toBe(0);
    expect(scripted.creem.writes()).toEqual([]);
  });

  it("is unchanged on a second run", async () => {
    const { creem, apply } = await cli();
    expect((await apply("--yes")).code).toBe(0);
    creem.calls.length = 0;
    const again = await apply("--yes");
    expect(again.code).toBe(0);
    expect(creem.writes()).toEqual([]);
    expect(again.stdout).toContain("nothing to write");
  });

  it("goes on after a write fails, reports what was written, and exits 6", async () => {
    const { creem, apply } = await cli();
    creem.fail(isWriteOf("team"), 400, { code: "bad_request", message: "Not today." });
    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.itemsFailed);
    const report = JSON.parse(result.stdout);
    expect(report.mode).toBe("apply");
    expect(report.items.map((i: Json) => [i.key, i.status])).toEqual([
      ["api-calls", "done"],
      ["starter", null],
      ["pro", "done"],
      ["team", "failed"],
      // The group is written with the two products that exist, and says which it left out.
      ["plans", "done"],
      // The discount's only product was not written, so the discount is not either.
      ["launch", "failed"],
    ]);
    const item = (key: string) => report.items.find((i: Json) => i.key === key);
    expect(item("team").error).toMatchObject({ code: "bad_request", status: 400 });
    expect(item("plans").warnings).toEqual([
      expect.objectContaining({ code: "product_not_written" }),
    ]);
    expect(item("launch").error).toMatchObject({ code: "dependency_failed" });
    expect(creem.state.productGroups[0].products).toHaveLength(2);
    expect(creem.state.discounts).toEqual([]);
    expect(result.stderr).toContain("team, launch");
    expect(result.stderr).toContain("stay written");
    expect(result.stderr).toContain("the next run finishes the rest");
  });

  it("does not block a product on a meter that shares a failed product's key", async () => {
    // Keys are unique within a kind only: here a meter and a product are both `shared`.
    const meter = { ...(FILE.meters as Json[])[0], external_id: "shared" };
    const usage = { meter_external_id: "shared", unit_price: 1, settlement_mode: "postpaid" };
    const file = {
      version: 1,
      meters: [meter],
      products: [
        product("shared"),
        product("metered", {
          billing_type: "recurring",
          billing_period: "every-month",
          usage_prices: [usage],
        }),
      ],
    };
    const { creem, apply } = await cli(file);
    creem.fail((call) => isWriteOf("shared")(call) && call.path.includes("products"), 400, {
      code: "bad_request",
      message: "Not today.",
    });
    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.itemsFailed);
    const report = JSON.parse(result.stdout);
    expect(report.items.map((i: Json) => [i.kind, i.key, i.status])).toEqual([
      ["meter", "shared", "done"],
      ["product", "shared", "failed"],
      ["product", "metered", "done"],
    ]);
  });

  it("stops at a dry run answered as a write, and prints what it wrote before", async () => {
    const { creem, apply } = await cli();
    // The check passes; from the first write of a product on, the server ignores dry_run.
    const real = creem.client.products.create.bind(creem.client.products);
    vi.spyOn(creem.client.products, "create").mockImplementation(async (request, options) => {
      if (creem.writes().length) creem.ignoreDryRun = true;
      return real(request, options);
    });
    const result = await apply("--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.unexpected);
    expect(result.stderr).toContain("The apply stopped");
    expect(result.stderr).not.toContain("migration stopped");
    expect(result.stdout).toContain(`Applied ${path}`);
    expect(result.stdout).toMatch(/api-calls\s+API calls ✓/);
    expect(result.stdout).toContain("not written");
  });

  it("--dry-run prints what validate prints and writes nothing", async () => {
    const { creem, apply, getRevision } = await cli();
    const dryRun = await apply("--dry-run");
    expect(dryRun.code).toBe(0);
    expect(creem.writes()).toEqual([]);
    expect(getRevision).not.toHaveBeenCalled();
    const other = await cli();
    const validate = await harness(other.creem.client).run(["catalog", "validate", "--file", path]);
    expect(dryRun.stdout).toBe(validate.stdout);
    expect(dryRun.stdout).toContain("Nothing was written.");
  });

  it("fails before any request when the file is not a catalog file", async () => {
    const { creem, apply, getRevision } = await cli({ version: 2 });
    const result = await apply("--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.usage);
    expect(creem.calls).toEqual([]);
    expect(getRevision).not.toHaveBeenCalled();
  });
});
