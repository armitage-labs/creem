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

  it("creates a single-product group and reports unchanged on a second run", async () => {
    const singleGroupFile: Json = {
      version: 1,
      products: [product("pro-monthly")],
      product_groups: [
        { external_id: "plans", name: "Plans", products: [{ external_id: "pro-monthly" }] },
      ],
    };
    const { creem, apply } = await cli(singleGroupFile);
    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.ok);
    const report = JSON.parse(result.stdout);
    expect(report.summary).toMatchObject({ create: 2, update: 0, unchanged: 0, failed: 0 });
    expect(creem.state.productGroups).toHaveLength(1);
    expect(creem.state.productGroups[0].products).toEqual([
      expect.objectContaining({ external_id: "pro-monthly" }),
    ]);

    creem.calls.length = 0;
    const again = await apply("--yes");
    expect(again.code).toBe(MIGRATION_EXIT_CODES.ok);
    expect(creem.writes()).toEqual([]);
    expect(again.stdout).toContain("nothing to write");
  });

  it("creates a single-product group referencing a stored product not listed in the file", async () => {
    const { creem, apply } = await cli({
      version: 1,
      product_groups: [
        { external_id: "solo", name: "Solo", products: [{ external_id: "starter" }] },
      ],
    });
    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.ok);
    expect(creem.state.productGroups).toHaveLength(1);
    expect(creem.state.productGroups[0].products).toEqual([
      expect.objectContaining({ external_id: "starter" }),
    ]);
  });

  it("updates a product group omitting products without clearing its existing members", async () => {
    const { creem, apply } = await cli({
      version: 1,
      product_groups: [{ external_id: "plans", name: "All plans" }],
    });
    await creem.client.productGroups.create({
      createProductGroupRequestEntity: {
        externalId: "plans",
        name: "Plans",
        products: [{ externalId: "starter" }, { externalId: "pro" }],
      },
    });
    creem.calls.length = 0;

    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.ok);
    expect(creem.state.productGroups[0].name).toBe("All plans");
    expect(creem.state.productGroups[0].products.map((p: Json) => p.external_id)).toEqual([
      "starter",
      "pro",
    ]);
    const write = creem.writes().find(isWriteOf("plans"));
    expect(write).toBeDefined();
    expect("products" in (write!.body ?? {})).toBe(false);
  });

  it("clears a product group when products is explicitly empty", async () => {
    const { creem, apply } = await cli({
      version: 1,
      product_groups: [{ external_id: "plans", products: [] }],
    });
    await creem.client.productGroups.create({
      createProductGroupRequestEntity: {
        externalId: "plans",
        name: "Plans",
        products: [{ externalId: "starter" }, { externalId: "pro" }],
      },
    });
    creem.calls.length = 0;

    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.ok);
    expect(creem.state.productGroups[0].products).toEqual([]);
    const write = creem.writes().find(isWriteOf("plans"));
    expect(write?.body?.products).toEqual([]);
  });

  it("writes a 2-product group with 1 remaining product and warning when one product write fails", async () => {
    const { creem, apply } = await cli({
      version: 1,
      products: [product("starter"), product("team")],
      product_groups: [
        {
          external_id: "plans",
          name: "Plans",
          products: [{ external_id: "starter" }, { external_id: "team" }],
        },
      ],
    });
    creem.fail(isWriteOf("team"), 400, { code: "bad_request", message: "Not today." });

    const result = await apply("--json", "--yes");
    expect(result.code).toBe(MIGRATION_EXIT_CODES.itemsFailed);
    const report = JSON.parse(result.stdout);
    const groupItem = report.items.find((i: Json) => i.key === "plans");
    expect(groupItem.status).toBe("done");
    expect(groupItem.warnings).toEqual([
      expect.objectContaining({
        code: "product_not_written",
        message: expect.stringContaining("team"),
      }),
    ]);
    expect(creem.state.productGroups).toHaveLength(1);
    expect(creem.state.productGroups[0].products.map((p: Json) => p.external_id)).toEqual([
      "starter",
    ]);
  });

  it("fails a product group with dependency_failed when all its products fail to write, without creating or clearing it", async () => {
    // Creating a 1-product group whose product fails must not create an empty group.
    const created = await cli({
      version: 1,
      products: [product("team")],
      product_groups: [
        { external_id: "plans", name: "Plans", products: [{ external_id: "team" }] },
      ],
    });
    created.creem.fail(isWriteOf("team"), 400, { code: "bad_request", message: "Not today." });

    const createResult = await created.apply("--json", "--yes");
    expect(createResult.code).toBe(MIGRATION_EXIT_CODES.itemsFailed);
    const createReport = JSON.parse(createResult.stdout);
    expect(createReport.items.find((i: Json) => i.key === "plans")).toMatchObject({
      status: "failed",
      error: {
        code: "dependency_failed",
        message: expect.stringContaining("None of the group's products was written"),
      },
    });
    expect(created.creem.state.productGroups).toEqual([]);
    expect(created.creem.writes().some(isWriteOf("plans"))).toBe(false);

    // Updating an existing group to a single product that fails must keep the stored members intact.
    const updated = await cli({
      version: 1,
      products: [product("team")],
      product_groups: [
        { external_id: "plans", name: "Team only", products: [{ external_id: "team" }] },
      ],
    });
    await updated.creem.client.productGroups.create({
      createProductGroupRequestEntity: {
        externalId: "plans",
        name: "Plans",
        products: [{ externalId: "starter" }, { externalId: "pro" }],
      },
    });
    updated.creem.calls.length = 0;
    updated.creem.fail(isWriteOf("team"), 400, { code: "bad_request", message: "Not today." });

    const updateResult = await updated.apply("--json", "--yes");
    expect(updateResult.code).toBe(MIGRATION_EXIT_CODES.itemsFailed);
    const updateReport = JSON.parse(updateResult.stdout);
    expect(updateReport.items.find((i: Json) => i.key === "plans")).toMatchObject({
      status: "failed",
      error: {
        code: "dependency_failed",
        message: expect.stringContaining("None of the group's products was written"),
      },
    });
    expect(updated.creem.writes().some(isWriteOf("plans"))).toBe(false);
    expect(updated.creem.state.productGroups[0].name).toBe("Plans");
    expect(updated.creem.state.productGroups[0].products.map((p: Json) => p.external_id)).toEqual([
      "starter",
      "pro",
    ]);
  });
});
