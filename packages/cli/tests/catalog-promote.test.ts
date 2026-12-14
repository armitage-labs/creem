import { describe, it, expect, vi } from "vitest";
import type { CliContext } from "../src/lib/context";
import { harness } from "./helpers";
import { pairKindOf } from "../src/lib/catalog/pairing";
import {
  discountJson,
  fakeCatalog,
  featureJson,
  meterJson,
  productGroupJson,
  sideProduct,
  type Catalog,
  type CatalogCall,
} from "./promote-fixtures";

/**
 * ENG-2437: `creem catalog promote`, `link` and `unlink` against the two-sided
 * in-memory store (`promote-fixtures.ts`), through the real SDK.
 */

type Json = Record<string, any>;

const meter = (side: "t" | "l", fields: Json = {}) =>
  meterJson(`mtr_${side}1`, {
    external_id: "api-calls",
    name: "API calls",
    event_name: "api.call",
    ...fields,
  });

/** A paired meter, a paired product and a keyless test product whose live namesake has no key. */
const store = (): { test: Partial<Catalog>; live: Partial<Catalog> } => ({
  test: {
    meters: [meter("t")],
    products: [
      sideProduct("test", "prod_t1", { name: "Pro", external_id: "pro" }),
      sideProduct("test", "prod_t2", { name: "Team", price: 3000 }),
    ],
  },
  live: {
    meters: [meter("l")],
    products: [
      sideProduct("live", "prod_l1", { name: "Pro", external_id: "pro" }),
      sideProduct("live", "prod_l2", { name: "Team", price: 2000 }),
    ],
  },
});

/** A store where every test item is paired, and one product changed in test. */
const pairedStore = () => {
  const initial = store();
  initial.test.products = [
    sideProduct("test", "prod_t1", { name: "Pro Plan", external_id: "pro" }),
  ];
  initial.live.products = [sideProduct("live", "prod_l1", { name: "Pro", external_id: "pro" })];
  return initial;
};

interface Script {
  confirms?: boolean[];
  answers?: string[];
  choices?: unknown[];
}

function cli(fake: ReturnType<typeof fakeCatalog>, script: Script & Partial<CliContext> = {}) {
  const { confirms = [], answers = [], choices = [], ...overrides } = script;
  const asked: string[] = [];
  const confirm = vi.fn(async (message: string) => {
    asked.push(`confirm: ${message}`);
    if (!confirms.length) throw new Error(`UNEXPECTED_CONFIRM ${message}`);
    return confirms.shift()!;
  });
  const ask = vi.fn(async (message: string, defaultValue?: string) => {
    asked.push(`ask: ${message} [${defaultValue ?? ""}]`);
    if (!answers.length) throw new Error(`UNEXPECTED_ASK ${message}`);
    const answer = answers.shift()!;
    return answer === "" ? (defaultValue ?? "") : answer;
  });
  const choose = vi.fn(async (message: string, options: { name: string; value: unknown }[]) => {
    asked.push(`choose: ${message} ${options.map((o) => o.name).join(" | ")}`);
    if (!choices.length) throw new Error(`UNEXPECTED_CHOOSE ${message}`);
    const choice = choices.shift();
    const option = options.find((o) =>
      typeof choice === "number" ? false : JSON.stringify(o.value) === JSON.stringify(choice),
    );
    return (typeof choice === "number" ? options[choice] : option)!.value;
  });
  const h = harness(fake.live, {
    clientFor: async (environment) => (environment === "live" ? fake.live : fake.test),
    confirm,
    ask: ask as CliContext["ask"],
    choose: choose as CliContext["choose"],
    ...overrides,
  });
  return { ...h, asked, confirm };
}

const json = (text: string) => JSON.parse(text) as Json;
const describeCall = (c: CatalogCall) =>
  `${c.side} ${c.method} ${c.path}${c.dryRun ? " dry_run" : ""}`;

describe("creem catalog promote --dry-run", () => {
  it("runs Creem's dry run over every page, writes nothing, and prints run_id, every item and its result", async () => {
    const fake = fakeCatalog(store(), { pageSize: 1 });
    const { run } = cli(fake);
    const result = await run(["catalog", "promote", "--dry-run", "--json"]);
    expect(fake.writes()).toEqual([]);
    expect(fake.promotes()).toHaveLength(3);
    expect(fake.promotes().every((c) => c.dryRun)).toBe(true);
    // Each later page sends the previous next_cursor, with the same select and dry_run.
    expect(fake.promotes().map((c) => c.body?.cursor ?? null)).toEqual([
      null,
      "cur_cprun_101_1",
      "cur_cprun_101_2",
    ]);
    const output = json(result.stdout);
    expect(output.run).toBeNull();
    expect(output.preview.runId).toBe("cprun_101");
    expect(output.preview.dryRun).toBe(true);
    expect(output.preview.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["mtr_t1", "unchanged"],
      ["prod_t1", "unchanged"],
      ["prod_t2", "needs_key"],
    ]);
    expect(output.preview.summary).toMatchObject({ unchanged: 2, needsKey: 1 });
    // A dry run with an item still needs_key exits 4, like the run would.
    expect(result.code).toBe(4);
  });

  it("prints each item with its result, error code and message, and the proposed key with numbered candidates", async () => {
    const initial = store();
    initial.test.products!.push(
      sideProduct("test", "prod_t3", {
        name: "Enterprise",
        external_id: "enterprise",
        metadata: {},
      }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l3", {
        name: "Enterprise",
        external_id: "enterprise",
        metadata: { stripe_lookup_key: "ent" },
      }),
    );
    const fake = fakeCatalog(initial);
    const { run } = cli(fake);
    const result = await run(["catalog", "promote", "--dry-run"]);
    expect(result.stdout).toContain("cprun_101");
    expect(result.stdout).toMatch(/meter\s+mtr_t1 → mtr_l1\s+unchanged/);
    expect(result.stdout).toMatch(/product\s+prod_t2\s+needs_key/);
    expect(result.stdout).toContain("proposed key prod_t2");
    expect(result.stdout).toMatch(/1\. prod_l2 "Team" \(no key\), differs in price/);
    expect(result.stdout).toMatch(/product\s+prod_t3 → prod_l3\s+conflict/);
    expect(result.stdout).toContain("live_metadata_not_in_test: The live product's metadata");
    expect(result.code).toBe(4);
  });

  it("stops when Creem answers a dry run as a real run (Q59)", async () => {
    const fake = fakeCatalog(pairedStore(), { ignoreDryRun: true });
    const { run } = cli(fake);
    const result = await run(["catalog", "promote", "--dry-run", "--json"]);
    expect(result.code).toBe(1);
    expect(json(result.stderr).error.message).toMatch(/dry run/);
    expect(fake.promotes()).toHaveLength(1);
  });

  it("sends --select per kind, all or test ids", async () => {
    const fake = fakeCatalog(store());
    const { run } = cli(fake);
    await run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "products=prod_t1,prod_t2",
      "--select",
      "meters=all",
    ]);
    expect(fake.promotes()[0].body).toEqual({
      select: { products: ["prod_t1", "prod_t2"], meters: "all" },
    });
    const bad = await run(["catalog", "promote", "--dry-run", "--select", "coupons=all"]);
    expect(bad.code).toBe(2);
  });

  it("runs on live only, with the live key", async () => {
    const fake = fakeCatalog(store());
    const { run } = cli(fake);
    const result = await run(["catalog", "promote", "--dry-run", "--environment", "test"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("live");
    expect(fake.calls).toEqual([]);
  });
});

describe("creem catalog promote --yes", () => {
  it("runs the dry run, then the real run over every page, and exits 0 when every item is written", async () => {
    const fake = fakeCatalog(pairedStore(), { pageSize: 1, checkBatches: 2 });
    const { run } = cli(fake);
    const result = await run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(0);
    expect(fake.promotes().map((c) => [c.dryRun === true, c.body?.cursor ?? null])).toEqual([
      [true, null],
      [true, "cur_cprun_101_1"],
      [false, null],
      [false, "cur_cprun_102_1"],
      [false, "cur_cprun_102_2"],
    ]);
    const output = json(result.stdout);
    expect(output.preview.runId).toBe("cprun_101");
    expect(output.run.runId).toBe("cprun_102");
    expect(output.run.validation).toMatchObject({ passed: true, written: true, checkedBatches: 2 });
    expect(output.run.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["mtr_t1", "unchanged"],
      ["prod_t1", "updated"],
    ]);
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
  });

  it("never confirms a key: a needs_key item stays needs_key, nothing is paired, and the exit code is 4", async () => {
    const fake = fakeCatalog(store());
    const { run, confirm } = cli(fake);
    const result = await run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(4);
    expect(fake.writes()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(json(result.stdout).run.items.find((i: Json) => i.testId === "prod_t2").result).toBe(
      "needs_key",
    );
  });

  it("stops before the real run on a possible_rename, unless --create names the item", async () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    const fake = fakeCatalog(initial);
    const { run } = cli(fake);
    const stopped = await run(["catalog", "promote", "--yes"]);
    expect(stopped.code).toBe(4);
    expect(fake.realRuns()).toEqual([]);
    expect(stopped.stdout).toMatch(/possible_rename/);
    expect(stopped.stdout).toMatch(/1\. prod_l5 "Starter" \(key starter\)/);
    expect(stopped.stderr).toContain("--create prod_t5");
    const created = await run(["catalog", "promote", "--yes", "--create", "prod_t5", "--json"]);
    expect(created.code).toBe(0);
    expect(fake.realRuns()).toHaveLength(1);
    expect(json(created.stdout).run.items.find((i: Json) => i.testId === "prod_t5").result).toBe(
      "created",
    );
  });

  it("writes nothing when the check refuses an item, and writes the rest with --force", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.refuse("mtr_t1", 409, "meter_in_use", "An active product prices the meter.");
    const { run } = cli(fake);
    const held = await run(["catalog", "promote", "--yes"]);
    expect(held.code).toBe(4);
    expect(fake.stores.live.products[0].name).toBe("Pro");
    expect(held.stdout).toMatch(/meter\s+mtr_t1 → mtr_l1\s+conflict/);
    expect(held.stdout).toContain("meter_in_use: An active product prices the meter.");
    expect(held.stdout).toMatch(/product\s+prod_t1 → prod_l1\s+not_written/);
    expect(held.stdout).toContain("promote_check_failed");
    expect(held.stdout).toMatch(/nothing was written/i);
    expect(held.stderr).toContain("--force");
    const forced = await run(["catalog", "promote", "--yes", "--force", "--json"]);
    expect(forced.code).toBe(4);
    expect(fake.realRuns().at(-1)?.body).toEqual({ force: true });
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
  });

  it("reports blocked and not_written items, and exits 4 for blocked", async () => {
    const initial = pairedStore();
    initial.test.meters!.push(meterJson("mtr_t9", { name: "Seats" }));
    initial.test.products!.push(
      sideProduct("test", "prod_t3", {
        name: "Usage",
        external_id: "usage",
        usage_prices: [{ meter_id: "mtr_t9" }],
      }),
    );
    const fake = fakeCatalog(initial);
    fake.changeAfterCheck("prod_t1");
    const { run } = cli(fake);
    const result = await run(["catalog", "promote", "--yes", "--select", "products=all"]);
    expect(result.code).toBe(4);
    expect(result.stdout).toMatch(/product\s+prod_t3\s+blocked\s+by meter mtr_t9/);
    expect(result.stdout).toContain("changed_since_check");
  });

  it("asks for --yes in non-interactive mode before anything runs", async () => {
    const fake = fakeCatalog(pairedStore());
    const { run } = cli(fake);
    const result = await run(["catalog", "promote"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--yes");
    expect(fake.calls).toEqual([]);
  });
});

describe("creem catalog promote, interactive", () => {
  it("pairs a needs_key item with a picked candidate, live first, then re-runs the dry run and asks before the real run", async () => {
    const fake = fakeCatalog(store());
    const h = cli(fake, {
      isTTY: true,
      // pick candidate 1, accept the proposed key, confirm the pair, confirm the real run
      choices: [{ action: "pair", liveId: "prod_l2" }],
      answers: [""],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toMatch(/choose: prod_t2 "Team" needs a key/);
    expect(h.asked[0]).toContain('1. prod_l2 "Team" (no key), differs in price');
    expect(h.asked[1]).toBe("ask: Key for prod_t2 and prod_l2 [prod_t2]");
    expect(h.asked[2]).toMatch(
      /confirm: Write the key prod_t2 on LIVE prod_l2 \(no key\), then on TEST prod_t2 \(no key\)\?/,
    );
    expect(h.asked[3]).toMatch(/confirm: Promote to LIVE: 1 updated, 2 unchanged\?/);
    expect(fake.calls.filter((c) => c.method !== "GET").map(describeCall)).toEqual([
      "live POST /v1/catalog/promote dry_run",
      "live PATCH /v1/products/prod_l2 dry_run",
      "test PATCH /v1/products/prod_t2 dry_run",
      "live PATCH /v1/products/prod_l2",
      "test PATCH /v1/products/prod_t2",
      "live POST /v1/catalog/promote dry_run",
      "live POST /v1/catalog/promote",
    ]);
    expect(fake.stores.live.products[1]).toMatchObject({ external_id: "prod_t2", price: 3000 });
  });

  it("runs the dry run again after each pairing, so the next item isn't offered a live item that was just paired", async () => {
    const initial = store();
    initial.test.products!.push(sideProduct("test", "prod_t3", { name: "Team", price: 3000 }));
    const fake = fakeCatalog(initial);
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }, { action: "skip" }],
      answers: [""],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote"]);
    const chooses = h.asked.filter((line) => line.startsWith("choose:"));
    expect(chooses[0]).toMatch(/choose: prod_t2 "Team" needs a key.*prod_l2/);
    expect(chooses[1]).toMatch(/choose: prod_t3 "Team" needs a key/);
    expect(chooses[1]).not.toContain("prod_l2");
    // The second dry run, after the pairing, asks the next question; the skip writes nothing.
    expect(fake.promotes().filter((c) => c.dryRun)).toHaveLength(2);
    expect(fake.stores.live.products.find((p) => p.id === "prod_l2")?.external_id).toBe("prod_t2");
    expect(fake.stores.live.products.filter((p) => p.name === "Team")).toHaveLength(1);
    expect(result.code).toBe(4);
  });

  it("runs the dry run again after each feature pairing, before the next feature's question", async () => {
    const initial = pairedStore();
    initial.test.products![0].features = [
      featureJson("feat_t1", "custom", "Support"),
      featureJson("feat_t2", "custom", "Support"),
    ];
    initial.live.products![0].features = [featureJson("feat_l1", "custom", "Support")];
    const fake = fakeCatalog(initial);
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "feat_l1" }],
      answers: ["support"],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(h.asked.filter((line) => line.startsWith("choose:"))).toHaveLength(1);
    expect(result.code).toBe(0);
    expect(fake.stores.live.products[0].features).toHaveLength(2);
  });

  it("writes nothing when the merchant declines the real run", async () => {
    const fake = fakeCatalog(pairedStore());
    const h = cli(fake, { isTTY: true, confirms: [false] });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(2);
    expect(fake.realRuns()).toEqual([]);
    expect(fake.writes()).toEqual([]);
  });

  it("gives a keyless item with no live match a key on test only, so promote creates it", async () => {
    const initial = pairedStore();
    initial.test.products!.push(sideProduct("test", "prod_t6", { name: "Addon" }));
    const fake = fakeCatalog(initial);
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "test-only" }],
      answers: ["addon"],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(0);
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/products/prod_t6"]);
    expect(fake.stores.live.products.find((p) => p.external_id === "addon")).toBeDefined();
  });

  it("shows a possible_rename before the real run and re-pairs instead of creating", async () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    const fake = fakeCatalog(initial);
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l5" }],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote", "--select", "products=prod_t5"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toMatch(
      /choose: prod_t5 has no live match, but live has items with its name \("Starter"\)\. Create it, or re-pair it/,
    );
    expect(h.asked[1]).toMatch(
      /confirm: Write the key starter-2 on LIVE prod_l5 \(currently starter\), then on TEST prod_t5 \(currently starter-2\)\?/,
    );
    expect(fake.stores.live.products.filter((p) => p.name === "Starter")).toHaveLength(1);
    expect(fake.stores.live.products.find((p) => p.id === "prod_l5")?.external_id).toBe(
      "starter-2",
    );
  });

  it("copies live-only metadata into test when the merchant confirms, and the next dry run updates the item (Q102)", async () => {
    const initial = pairedStore();
    initial.test.products![0].metadata = { plan: "pro" };
    initial.live.products![0].metadata = { plan: "pro", stripe_lookup_key: "pro_m" };
    const fake = fakeCatalog(initial);
    const h = cli(fake, { isTTY: true, confirms: [true, true] });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toBe(
      "confirm: Copy the live-only metadata key stripe_lookup_key of LIVE prod_l1 into TEST prod_t1?",
    );
    expect(fake.stores.test.products[0].metadata).toEqual({
      plan: "pro",
      stripe_lookup_key: "pro_m",
    });
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/products/prod_t1"]);
    expect(fake.realRuns()).toHaveLength(1);
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
  });

  it("never copies metadata under --yes", async () => {
    const initial = pairedStore();
    initial.live.products![0].metadata = { stripe_lookup_key: "pro_m" };
    const fake = fakeCatalog(initial);
    const { run, confirm } = cli(fake);
    const result = await run(["catalog", "promote", "--yes"]);
    expect(result.code).toBe(4);
    expect(confirm).not.toHaveBeenCalled();
    expect(fake.writes().filter((c) => c.side === "test")).toEqual([]);
  });

  it("offers to write the rest when the dry run refused an item, and sends force only after that confirmation", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.refuse("mtr_t1", 409, "meter_in_use");
    const h = cli(fake, { isTTY: true, confirms: [true] });
    const result = await h.run(["catalog", "promote"]);
    expect(h.asked[0]).toMatch(
      /1 item is refused \(conflict or failed\) and stays out; promote the other 1 to LIVE/,
    );
    expect(fake.realRuns()[0].body).toEqual({ force: true });
    expect(result.code).toBe(4);
  });
});

describe("creem catalog link", () => {
  it("checks the key on both sides, then writes live first and test second; the next dry run pairs them", async () => {
    const fake = fakeCatalog(store());
    const { run } = cli(fake);
    const result = await run([
      "catalog",
      "link",
      "--kind",
      "product",
      "--test",
      "prod_t2",
      "--live",
      "prod_l2",
      "--key",
      "team",
      "--yes",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(fake.calls.filter((c) => c.method !== "GET").map(describeCall)).toEqual([
      "live PATCH /v1/products/prod_l2 dry_run",
      "test PATCH /v1/products/prod_t2 dry_run",
      "live PATCH /v1/products/prod_l2",
      "test PATCH /v1/products/prod_t2",
    ]);
    expect(json(result.stdout)).toMatchObject({
      kind: "product",
      key: "team",
      live: { id: "prod_l2", result: "updated" },
      test: { id: "prod_t2", result: "updated" },
    });
    const next = await run(["catalog", "promote", "--dry-run", "--json"]);
    expect(json(next.stdout).preview.items.find((i: Json) => i.testId === "prod_t2")).toMatchObject(
      { result: "updated", liveId: "prod_l2" },
    );
  });

  it("links a meter", async () => {
    const initial = store();
    initial.test.meters = [meter("t", { external_id: null })];
    initial.live.meters = [meter("l", { external_id: null })];
    const fake = fakeCatalog(initial);
    const { run } = cli(fake);
    const result = await run([
      "catalog",
      "link",
      "--kind",
      "meter",
      "--test",
      "mtr_t1",
      "--live",
      "mtr_l1",
      "--key",
      "api-calls",
      "--yes",
    ]);
    expect(result.code).toBe(0);
    expect(fake.stores.test.meters[0].external_id).toBe("api-calls");
    expect(fake.stores.live.meters[0].external_id).toBe("api-calls");
    expect(result.stdout).toContain("LIVE mtr_l1: updated");
  });

  it("stops before any write when the key is taken on either side", async () => {
    const initial = store();
    initial.test.products!.push(sideProduct("test", "prod_t7", { external_id: "team" }));
    const fake = fakeCatalog(initial);
    const { run } = cli(fake);
    const result = await run([
      "catalog",
      "link",
      "--kind",
      "product",
      "--test",
      "prod_t2",
      "--live",
      "prod_l2",
      "--key",
      "team",
      "--yes",
      "--json",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stderr).error.details.code).toBe("external_id_taken");
    expect(fake.writes()).toEqual([]);
  });

  it('reports "live written" when the test write fails, and a second link finishes the pair', async () => {
    const fake = fakeCatalog(store());
    fake.fail((c) => c.side === "test" && c.method === "PATCH" && !c.dryRun, 500, {
      code: "internal_error",
      message: "Boom",
    });
    const { run } = cli(fake);
    const args = [
      "catalog",
      "link",
      "--kind",
      "product",
      "--test",
      "prod_t2",
      "--live",
      "prod_l2",
      "--key",
      "team",
      "--yes",
    ];
    const first = await run(args);
    expect(first.code).toBe(4);
    expect(first.stderr).toContain("Live written: LIVE prod_l2 has the key team");
    // A 500 got no clear answer: the test write may have gone through.
    expect(first.stderr).toContain("TEST prod_t2 may or may not have been written");
    expect(first.stderr).toContain("creem catalog link");
    expect(fake.stores.live.products[1].external_id).toBe("team");
    expect(fake.stores.test.products[1].external_id).toBeNull();
    // The failure is gone; the same link writes live unchanged and test updated.
    const fakeAgain = fakeCatalog({ test: fake.stores.test, live: fake.stores.live });
    const again = await cli(fakeAgain).run([...args, "--json"]);
    expect(again.code).toBe(0);
    expect(json(again.stdout)).toMatchObject({
      live: { result: "unchanged" },
      test: { result: "updated" },
    });
  });

  it("proposes the live item's key, else the test id, and never takes a key from --yes alone", async () => {
    const initial = store();
    initial.live.products![1].external_id = "team-live";
    const fake = fakeCatalog(initial);
    const args = ["catalog", "link", "--kind", "product", "--test", "prod_t2", "--live", "prod_l2"];
    const unattended = await cli(fake).run([...args, "--yes"]);
    expect(unattended.code).toBe(2);
    expect(unattended.stderr).toContain("--key");
    expect(fake.writes()).toEqual([]);
    const h = cli(fake, { isTTY: true, answers: [""], confirms: [true] });
    const result = await h.run(args);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toBe("ask: Key for prod_t2 and prod_l2 [team-live]");
    expect(fake.stores.test.products[1].external_id).toBe("team-live");
    const keyless = fakeCatalog(store());
    const k = cli(keyless, { isTTY: true, answers: [""], confirms: [true] });
    await k.run(args);
    expect(k.asked[0]).toBe("ask: Key for prod_t2 and prod_l2 [prod_t2]");
  });

  it("writes a key with no live candidate on test only", async () => {
    const fake = fakeCatalog(store());
    const { run } = cli(fake);
    const result = await run([
      "catalog",
      "link",
      "--kind",
      "product",
      "--test",
      "prod_t2",
      "--key",
      "team",
      "--yes",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/products/prod_t2"]);
    expect(json(result.stdout).live).toBeNull();
  });
});

describe("creem catalog link --kind feature", () => {
  const featureStore = () => {
    const initial = store();
    initial.test.products = [
      sideProduct("test", "prod_t1", {
        name: "Pro",
        external_id: "pro",
        features: [
          featureJson("feat_t1", "custom", "Onboarding call", { external_id: "onboarding" }),
          featureJson("feat_t2", "custom", "Support"),
          featureJson("feat_t3", "licenseKey", "License"),
        ],
      }),
    ];
    initial.live.products = [
      sideProduct("live", "prod_l1", {
        name: "Pro",
        external_id: "pro",
        features: [
          featureJson("feat_l1", "custom", "Kickoff call"),
          featureJson("feat_l2", "custom", "Support"),
        ],
      }),
    ];
    return initial;
  };

  it("writes the key through each side's product write, live first, re-sending the product's complete set of that type", async () => {
    const fake = fakeCatalog(featureStore());
    const h = cli(fake, { isTTY: true, answers: [""], confirms: [true] });
    const result = await h.run([
      "catalog",
      "link",
      "--kind",
      "feature",
      "--product",
      "prod_t1",
      "--test",
      "feat_t1",
      "--live",
      "feat_l1",
    ]);
    expect(result.code).toBe(0);
    // The test feature's own key is proposed (a key renamed in test goes onto live).
    expect(h.asked[0]).toBe("ask: Key for feat_t1 and feat_l1 [onboarding]");
    expect(fake.writes().map(describeCall)).toEqual([
      "live PATCH /v1/products/prod_l1",
      "test PATCH /v1/products/prod_t1",
    ]);
    const liveWrite = fake.writes()[0].body!;
    expect(liveWrite.features.map((f: Json) => [f.id, f.external_id ?? null, f.type])).toEqual([
      ["feat_l1", "onboarding", "custom"],
      ["feat_l2", null, "custom"],
    ]);
    expect(fake.stores.live.products[0].features.map((f: Json) => f.id).sort()).toEqual([
      "feat_l1",
      "feat_l2",
    ]);
    expect(fake.stores.test.products[0].features).toHaveLength(3);
    const next = await h.run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "products=all",
    ]);
    expect(json(next.stdout).preview.items[0]).toMatchObject({
      testId: "prod_t1",
      result: "updated",
    });
  });

  it("is safe to run again: its live write is then unchanged", async () => {
    const fake = fakeCatalog(featureStore());
    const args = [
      "catalog",
      "link",
      "--kind",
      "feature",
      "--product",
      "prod_t1",
      "--test",
      "feat_t1",
      "--live",
      "feat_l1",
      "--key",
      "onboarding",
      "--yes",
      "--json",
    ];
    await cli(fake).run(args);
    const again = await cli(fake).run(args);
    expect(json(again.stdout)).toMatchObject({
      live: { result: "unchanged" },
      test: { result: "unchanged" },
    });
  });

  it("asks to link the product first when the test product has no key", async () => {
    const initial = featureStore();
    initial.test.products![0].external_id = null;
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "link",
      "--kind",
      "feature",
      "--product",
      "prod_t1",
      "--test",
      "feat_t2",
      "--live",
      "feat_l2",
      "--key",
      "support",
      "--yes",
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("link the product first");
    expect(fake.writes()).toEqual([]);
  });
});

describe("creem catalog unlink", () => {
  it("clears the live item's key after confirmation, so the pair breaks", async () => {
    const fake = fakeCatalog(store());
    const declined = cli(fake, { isTTY: true, confirms: [false] });
    expect(
      (await declined.run(["catalog", "unlink", "--kind", "product", "--live", "prod_l1"])).code,
    ).toBe(2);
    expect(fake.writes()).toEqual([]);
    const h = cli(fake, { isTTY: true, confirms: [true] });
    const result = await h.run(["catalog", "unlink", "--kind", "product", "--live", "prod_l1"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toBe(
      "confirm: Clear the key pro on LIVE prod_l1? Its test item is no longer paired.",
    );
    expect(fake.writes().map(describeCall)).toEqual(["live PATCH /v1/products/prod_l1"]);
    expect(fake.writes()[0].body).toEqual({ external_id: null });
    const next = await h.run(["catalog", "promote", "--dry-run", "--json"]);
    expect(json(next.stdout).preview.items.find((i: Json) => i.testId === "prod_t1")).toMatchObject(
      { result: "created" },
    );
  });

  it("needs --yes in non-interactive mode", async () => {
    const fake = fakeCatalog(store());
    const result = await cli(fake).run([
      "catalog",
      "unlink",
      "--kind",
      "meter",
      "--live",
      "mtr_l1",
    ]);
    expect(result.code).toBe(2);
    expect(fake.writes()).toEqual([]);
    const ok = await cli(fake).run([
      "catalog",
      "unlink",
      "--kind",
      "meter",
      "--live",
      "mtr_l1",
      "--yes",
    ]);
    expect(ok.code).toBe(0);
    expect(fake.stores.live.meters[0].external_id).toBeNull();
  });
});

describe("creem catalog: the store's test and live keys", () => {
  const withEnv = async (env: Record<string, string | undefined>, body: () => Promise<void>) => {
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(env))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    try {
      await body();
    } finally {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  };

  it("takes CREEM_LIVE_API_KEY / CREEM_TEST_API_KEY, else the current key of that environment", async () => {
    const { environmentApiKey } = await import("../src/lib/api");
    await withEnv(
      {
        CREEM_API_KEY: "creem_test_current",
        CREEM_LIVE_API_KEY: undefined,
        CREEM_TEST_API_KEY: undefined,
      },
      async () => {
        expect(environmentApiKey("test")).toBe("creem_test_current");
        expect(environmentApiKey("live")).toBeUndefined();
      },
    );
    await withEnv(
      {
        CREEM_API_KEY: "creem_test_current",
        CREEM_LIVE_API_KEY: "creem_livekey",
        CREEM_TEST_API_KEY: "creem_test_other",
      },
      async () => {
        expect(environmentApiKey("live")).toBe("creem_livekey");
        expect(environmentApiKey("test")).toBe("creem_test_other");
      },
    );
    await withEnv({ CREEM_LIVE_API_KEY: "creem_test_wrong" }, async () => {
      expect(() => environmentApiKey("live")).toThrow(/CREEM_LIVE_API_KEY is not a live key/);
    });
  });

  it("stops with exit 3 and names the variable when there is no live key outside a terminal", async () => {
    await withEnv(
      { CREEM_API_KEY: "creem_test_current", CREEM_LIVE_API_KEY: undefined },
      async () => {
        const h = harness(undefined, { isTTY: false });
        const result = await h.run(["catalog", "promote", "--dry-run"]);
        expect(result.code).toBe(3);
        expect(result.stderr).toContain("CREEM_LIVE_API_KEY");
      },
    );
  });
});

describe("creem catalog promote --data and feature keys on test only", () => {
  it("sends --data's select and force", async () => {
    const fake = fakeCatalog(pairedStore());
    const { run } = cli(fake);
    const result = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--data",
      JSON.stringify({ select: { products: "all" }, force: true }),
    ]);
    expect(result.code).toBe(0);
    expect(fake.realRuns()[0].body).toEqual({ select: { products: "all" }, force: true });
    const cursor = await run([
      "catalog",
      "promote",
      "--yes",
      "--data",
      JSON.stringify({ cursor: "x" }),
    ]);
    expect(cursor.code).toBe(2);
  });

  it("writes a feature key with no live feature on test only", async () => {
    const initial = store();
    initial.test.products = [
      sideProduct("test", "prod_t1", {
        external_id: "pro",
        features: [featureJson("feat_t1", "licenseKey", "License")],
      }),
    ];
    initial.live.products = [sideProduct("live", "prod_l1", { external_id: "pro" })];
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "link",
      "--kind",
      "feature",
      "--product",
      "prod_t1",
      "--test",
      "feat_t1",
      "--key",
      "license",
      "--yes",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/products/prod_t1"]);
    expect(fake.stores.test.products[0].features[0]).toMatchObject({
      id: "feat_t1",
      external_id: "license",
      license_key: { activation_limit: 1, expiry: null },
    });
  });
});

describe("creem catalog: a test-only feature key needs no live product", () => {
  /** A new keyed test product (nothing in live) with two identical keyless license features. */
  const newProductStore = () => ({
    test: {
      products: [
        sideProduct("test", "prod_t8", {
          name: "Studio",
          external_id: "studio",
          features: [
            featureJson("feat_t1", "licenseKey", "License"),
            featureJson("feat_t2", "licenseKey", "License"),
          ],
        }),
      ],
    },
    live: { products: [] },
  });

  it("catalog link --kind feature without --live writes through the test client alone", async () => {
    const fake = fakeCatalog(newProductStore());
    const environments: string[] = [];
    const h = cli(fake, {
      clientFor: async (environment) => {
        environments.push(environment);
        return environment === "live" ? fake.live : fake.test;
      },
    });
    const result = await h.run([
      "catalog",
      "link",
      "--kind",
      "feature",
      "--product",
      "prod_t8",
      "--test",
      "feat_t1",
      "--key",
      "license-a",
      "--yes",
      "--json",
    ]);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(environments).toEqual(["test"]);
    expect(fake.calls.filter((c) => c.side === "live")).toEqual([]);
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/products/prod_t8"]);
    expect(json(result.stdout)).toMatchObject({ live: null, test: { id: "feat_t1" } });
  });

  it("interactive promote gives such a feature its key on test only, and the next dry run creates the product", async () => {
    const fake = fakeCatalog(newProductStore());
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "test-only" }],
      answers: ["license-a"],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/products/prod_t8"]);
    expect(fake.stores.live.products.find((p) => p.external_id === "studio")).toBeDefined();
  });
});

describe("creem catalog promote: its per-page timeout", () => {
  it("waits 90 s per promote page unless --timeout is given, and says so in the help", async () => {
    const fake = fakeCatalog(pairedStore());
    const promote = vi.spyOn(fake.live.catalog, "promote");
    const { run } = cli(fake);
    await run(["catalog", "promote", "--dry-run", "--json"]);
    expect(promote.mock.calls[0][1]).toMatchObject({ timeoutMs: 90000 });
    promote.mockClear();
    await run(["catalog", "promote", "--dry-run", "--json", "--timeout", "5000"]);
    expect(promote.mock.calls[0][1]).toMatchObject({ timeoutMs: 5000 });
    const help = await run(["catalog", "promote", "--help"]);
    expect(help.stdout).toMatch(/90 s per page/);
  });
});

describe("creem catalog promote: a run that stops mid-way", () => {
  const interrupted = () => {
    const fake = fakeCatalog(pairedStore(), { pageSize: 1 });
    // The real run's second page fails; its first page already wrote.
    fake.fail(
      (c) => c.path === "/v1/catalog/promote" && !c.dryRun && c.body?.cursor !== undefined,
      502,
      {
        code: "bad_gateway",
        message: "Upstream timed out",
      },
    );
    return fake;
  };

  it("keeps the run_id and the pages it got, says to promote again, and exits 4 (--json)", async () => {
    const fake = interrupted();
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(4);
    const output = json(result.stdout);
    expect(output.run).toMatchObject({
      runId: "cprun_102",
      dryRun: false,
      cursor: "cur_cprun_102_1",
      summary: expect.objectContaining({ unchanged: 1 }),
    });
    expect(output.run.items.map((i: Json) => i.testId)).toEqual(["mtr_t1"]);
    const error = json(result.stderr).error;
    expect(error.message).toContain("cprun_102");
    expect(error.message).toContain("Upstream timed out");
    expect(error.suggestion).toMatch(/promote again; items already written answer `unchanged`/i);
  });

  it("keeps exit 3 for a 401 on a later page, with the partial report", async () => {
    const fake = fakeCatalog(pairedStore(), { pageSize: 1 });
    fake.fail(
      (c) => c.path === "/v1/catalog/promote" && !c.dryRun && c.body?.cursor !== undefined,
      401,
      {
        code: "unauthorized",
        message: "The API key was revoked.",
      },
    );
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(3);
    expect(json(result.stdout).run).toMatchObject({
      runId: "cprun_102",
      cursor: "cur_cprun_102_1",
    });
    const error = json(result.stderr).error;
    expect(error).toMatchObject({ type: "auth", status: 401 });
    expect(error.message).toContain("cprun_102");
    expect(error.suggestion).toMatch(/promote again; items already written answer `unchanged`/);
  });

  it("keeps a 429's status and Retry-After on a later page, with the partial report", async () => {
    const fake = fakeCatalog(pairedStore(), { pageSize: 1 });
    fake.fail(
      (c) => c.path === "/v1/catalog/promote" && !c.dryRun && c.body?.cursor !== undefined,
      429,
      { code: "rate_limited", message: "Too many requests." },
      { headers: { "retry-after": "30" } },
    );
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(4);
    expect(json(result.stdout).run.runId).toBe("cprun_102");
    expect(json(result.stderr).error).toMatchObject({ type: "api", status: 429, retryAfter: "30" });
    expect(json(result.stderr).error.suggestion).toMatch(/Retry-After/);
  });

  it("prints the partial report in the terminal", async () => {
    const fake = interrupted();
    const result = await cli(fake).run(["catalog", "promote", "--yes"]);
    expect(result.code).toBe(4);
    expect(result.stdout).toContain("Promote run (run cprun_102), interrupted");
    expect(result.stdout).toMatch(/meter\s+mtr_t1 → mtr_l1\s+unchanged/);
    expect(result.stderr).toMatch(/promote again/i);
  });
});

describe("creem catalog: every dry run is checked (Q59)", () => {
  /** A PATCH answer that says it wrote although dry_run was sent. */
  const wroteAnyway = (side: "test" | "live", id: string, fields: Json = {}) => ({
    ...sideProduct(side, id, fields),
    write_result: { result: "updated", dry_run: false, changes: [], warnings: [] },
  });

  it("link stops when live answers its dry run as a write, before test is asked", async () => {
    const fake = fakeCatalog(store());
    fake.fail(
      (c) => c.side === "live" && c.method === "PATCH" && c.dryRun === true,
      200,
      wroteAnyway("live", "prod_l2", { name: "Team" }),
    );
    const result = await cli(fake).run([
      "catalog",
      "link",
      "--kind",
      "product",
      "--test",
      "prod_t2",
      "--live",
      "prod_l2",
      "--key",
      "team",
      "--yes",
    ]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("LIVE prod_l2");
    expect(fake.calls.filter((c) => c.method === "PATCH").map(describeCall)).toEqual([
      "live PATCH /v1/products/prod_l2 dry_run",
    ]);
  });

  it("the metadata copy stops when test answers its dry run as a write", async () => {
    const initial = pairedStore();
    initial.live.products![0].metadata = { stripe_lookup_key: "pro_m" };
    const fake = fakeCatalog(initial);
    fake.fail(
      (c) => c.side === "test" && c.method === "PATCH" && c.dryRun === true,
      200,
      wroteAnyway("test", "prod_t1", { name: "Pro Plan", external_id: "pro" }),
    );
    const h = cli(fake, { isTTY: true, confirms: [true] });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("TEST prod_t1");
    expect(fake.writes()).toEqual([]);
    expect(fake.realRuns()).toEqual([]);
  });

  it("a dry-run page whose item says its write wasn't a dry run stops the command", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.fail((c) => c.path === "/v1/catalog/promote" && c.dryRun === true, 200, {
      run_id: "cprun_9",
      dry_run: true,
      summary: {
        created: 0,
        updated: 1,
        unchanged: 0,
        needs_key: 0,
        conflict: 0,
        failed: 0,
        blocked: 0,
        not_written: 0,
      },
      items: [
        {
          kind: "product",
          test_id: "prod_t1",
          live_id: "prod_l1",
          result: "updated",
          write_result: { result: "updated", dry_run: false, changes: [], warnings: [] },
        },
      ],
      validation: null,
      next_cursor: null,
    });
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(json(result.stderr).error.message).toContain("write_result.dry_run on prod_t1");
    expect(fake.realRuns()).toEqual([]);
  });
});

describe("creem catalog promote, interactive: refused items", () => {
  it("a failed item alone is refused too: the confirmed run sends force", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.refuse("mtr_t1", 500, "internal_error", "Boom");
    const h = cli(fake, { isTTY: true, confirms: [true] });
    await h.run(["catalog", "promote"]);
    expect(h.asked[0]).toMatch(/1 item is refused \(conflict or failed\)/);
    expect(fake.realRuns()[0].body).toEqual({ force: true });
  });
});

describe("creem catalog promote, interactive: the metadata copy (Q102)", () => {
  it("copies only the keys the merchant confirmed, never a key live gained since the dry run", async () => {
    const initial = pairedStore();
    initial.test.products![0].metadata = { plan: "pro" };
    initial.live.products![0].metadata = { plan: "pro", stripe_lookup_key: "pro_m" };
    const fake = fakeCatalog(initial);
    const questions: string[] = [];
    const h = cli(fake, {
      isTTY: true,
      confirm: async (message: string) => {
        questions.push(message);
        if (questions.length === 1) {
          // Live gains a key after the dry run, before the copy.
          fake.stores.live.products[0].metadata.region = "eu";
          return true;
        }
        return false;
      },
    });
    await h.run(["catalog", "promote"]);
    expect(questions[0]).toContain("stripe_lookup_key of LIVE prod_l1");
    expect(fake.writes().map((c) => c.body?.metadata)).toEqual([
      { plan: "pro", stripe_lookup_key: "pro_m" },
    ]);
  });
});

describe("creem catalog: the pairing question names each side's current key", () => {
  it("catalog link shows the key each item has now, so re-keying a paired item is visible", async () => {
    const initial = store();
    initial.live.products![1].external_id = "team-live";
    const fake = fakeCatalog(initial);
    const h = cli(fake, { isTTY: true, answers: ["team"], confirms: [false] });
    await h.run(["catalog", "link", "--kind", "product", "--test", "prod_t2", "--live", "prod_l2"]);
    expect(h.asked[1]).toBe(
      "confirm: Write the key team on LIVE prod_l2 (currently team-live), then on TEST prod_t2 (no key)?",
    );
  });

  it("interactive promote's pick names both sides' keys too", async () => {
    const fake = fakeCatalog(store());
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }],
      answers: ["team"],
      confirms: [false, false],
    });
    await h.run(["catalog", "promote"]);
    expect(h.asked[2]).toBe(
      "confirm: Write the key team on LIVE prod_l2 (no key), then on TEST prod_t2 (no key)?",
    );
  });
});

describe("creem catalog promote, interactive: a pick that fails", () => {
  /** Two keyless test products: Team (live has a keyless Team) and Solo (no live match). */
  const twoKeyless = () => {
    const initial = store();
    initial.test.products!.push(sideProduct("test", "prod_t3", { name: "Solo" }));
    return initial;
  };

  it("reports a 409 on the pairing check and goes on with the next item", async () => {
    const fake = fakeCatalog(twoKeyless());
    fake.fail((c) => c.side === "live" && c.method === "PATCH" && c.dryRun === true, 409, {
      code: "external_id_taken",
      message: "The external_id team is taken.",
    });
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }, { action: "skip" }],
      answers: ["team"],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.stderr).toContain("Not paired: The external_id team is taken.");
    expect(h.asked.filter((l) => l.startsWith("choose:"))[1]).toMatch(/prod_t3 "Solo" needs a key/);
    expect(fake.writes()).toEqual([]);
    expect(result.code).toBe(4);
  });

  it("reports a half-done pair, runs the dry run again, and offers the item again with the live key", async () => {
    const fake = fakeCatalog(twoKeyless());
    fake.fail((c) => c.side === "test" && c.method === "PATCH" && !c.dryRun, 422, {
      code: "invalid_external_id",
      message: "Boom",
    });
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }, { action: "skip" }, { action: "skip" }],
      answers: ["team"],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.stderr).toContain("Live written: LIVE prod_l2 has the key team");
    expect(result.stderr).toContain("TEST prod_t2 was not written");
    // The merchant never ran `catalog link`: the hint is the question that comes back.
    expect(result.stderr).not.toContain("Run the same creem catalog link again");
    expect(result.stderr).toContain(
      "The dry run runs again and asks about prod_t2 again: pick prod_l2 with the key team to finish the pair",
    );
    const chooses = h.asked.filter((l) => l.startsWith("choose:"));
    expect(chooses[1]).toMatch(/choose: prod_t2 "Team" needs a key/);
    expect(chooses[1]).toContain('1. prod_l2 "Team" (key team)');
    expect(chooses[2]).toMatch(/prod_t3 "Solo" needs a key/);
    expect(fake.promotes().filter((c) => c.dryRun)).toHaveLength(2);
    expect(result.code).toBe(4);
  });
});

describe("creem catalog promote, interactive: nothing to write", () => {
  it("says every item is unchanged and skips the real run", async () => {
    const initial = pairedStore();
    initial.test.products![0] = sideProduct("test", "prod_t1", { name: "Pro", external_id: "pro" });
    const fake = fakeCatalog(initial);
    const h = cli(fake, { isTTY: true });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain("Every item is unchanged: nothing to promote.");
    expect(h.confirm).not.toHaveBeenCalled();
    expect(fake.realRuns()).toEqual([]);
  });
});

describe("creem catalog promote: a forced run", () => {
  it("names the items the run refused that the preview hadn't", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.refuse("mtr_t1", 409, "meter_in_use");
    const h = cli(fake, {
      isTTY: true,
      confirm: async () => {
        // Between the preview and the run, live changes under prod_t1.
        fake.refuse("prod_t1", 409, "external_id_taken", "Taken since the preview.");
        return true;
      },
    });
    const result = await h.run(["catalog", "promote"]);
    expect(fake.realRuns()[0].body).toEqual({ force: true });
    expect(result.stdout).toContain(
      "Refused in the run, not in the preview: product prod_t1 (external_id_taken)",
    );
    expect(result.stdout).not.toMatch(/not in the preview: .*mtr_t1/);
    expect(result.code).toBe(4);
  });
});

describe("creem catalog promote: a run left with not_written items", () => {
  it("says to promote again when an item changed since the check, and exits 4", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.changeAfterCheck("prod_t1");
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    const run = json(result.stdout).run;
    expect(run.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["mtr_t1", "unchanged"],
      ["prod_t1", "not_written"],
    ]);
    expect(result.code).toBe(4);
    const error = json(result.stderr).error;
    expect(error.message).toContain("1 not_written");
    expect(error.suggestion).toMatch(/promote again/i);
  });

  it("names changed_since_check in its hint, in the terminal too", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.changeAfterCheck("prod_t1");
    const result = await cli(fake).run(["catalog", "promote", "--yes"]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain(
      "An item changed between the check and its write (changed_since_check): promote again; items already written answer `unchanged`.",
    );
  });

  it("an archived item that live doesn't have stays out of the exit code", async () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t4", { name: "Old", external_id: "old", status: "archived" }),
    );
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=prod_t1,prod_t4",
    ]);
    expect(json(result.stdout).run.items.find((i: Json) => i.testId === "prod_t4").error.code).toBe(
      "archived_not_in_live",
    );
    expect(result.code).toBe(0);
  });
});

describe("creem catalog promote, interactive: a write without a clear answer", () => {
  /** Two keyless test products "Team" and one keyless live "Team". */
  const twoTeams = () => {
    const initial = store();
    initial.test.products!.push(sideProduct("test", "prod_t3", { name: "Team", price: 3000 }));
    return initial;
  };

  it("says live may have the key, runs the dry run again before the next question, and offers the item again", async () => {
    const fake = fakeCatalog(twoTeams());
    // Live commits the key, then its answer is a 502.
    fake.fail(
      (c) => c.side === "live" && c.method === "PATCH" && !c.dryRun,
      502,
      { code: "bad_gateway", message: "Upstream timed out" },
      { afterWrite: true },
    );
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }, { action: "skip" }, { action: "skip" }],
      answers: ["team"],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(fake.stores.live.products.find((p) => p.id === "prod_l2")?.external_id).toBe("team");
    expect(fake.writes().map(describeCall)).toEqual(["live PATCH /v1/products/prod_l2"]);
    expect(result.stderr).toContain("LIVE prod_l2 may have the key team");
    expect(result.stderr).toContain("TEST prod_t2 was not written");
    expect(fake.promotes().filter((c) => c.dryRun)).toHaveLength(2);
    const chooses = h.asked.filter((l) => l.startsWith("choose:"));
    expect(chooses[1]).toMatch(/choose: prod_t2 "Team" needs a key/);
    expect(chooses[1]).toContain('prod_l2 "Team" (key team)');
    expect(chooses[2]).toMatch(/choose: prod_t3 "Team" needs a key/);
    expect(chooses[2]).not.toContain('prod_l2 "Team" (no key)');
    expect(result.code).toBe(4);
  });

  it("a write refused with a 4xx wrote nothing: no new dry run, the next item follows", async () => {
    const fake = fakeCatalog(twoTeams());
    fake.fail((c) => c.side === "live" && c.method === "PATCH" && !c.dryRun, 409, {
      code: "external_id_taken",
      message: "The external_id team is taken.",
    });
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }, { action: "skip" }],
      answers: ["team"],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.stderr).toContain("Not paired: The external_id team is taken.");
    expect(fake.promotes().filter((c) => c.dryRun)).toHaveLength(1);
    expect(h.asked.filter((l) => l.startsWith("choose:"))[1]).toMatch(/prod_t3 "Team" needs a key/);
    expect(result.code).toBe(4);
  });
});

describe("creem catalog promote, interactive: auth errors and the metadata copy's label", () => {
  it("a 401 during a pick stops the command with exit 3", async () => {
    const fake = fakeCatalog(store());
    fake.fail((c) => c.side === "test" && c.method === "GET", 401, {
      code: "unauthorized",
      message: "The API key was revoked.",
    });
    const h = cli(fake, { isTTY: true });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(3);
    expect(result.stderr).not.toContain("Not paired");
    expect(result.stderr).toContain("The API key was revoked.");
  });

  it("a 403 on the pairing check stops the command with exit 3", async () => {
    const fake = fakeCatalog(store());
    fake.fail((c) => c.side === "live" && c.method === "PATCH", 403, {
      code: "forbidden",
      message: "The key can't write products.",
    });
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "prod_l2" }],
      answers: ["team"],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(result.code).toBe(3);
    expect(result.stderr).not.toContain("Not paired");
    expect(fake.writes()).toEqual([]);
  });

  it("a failed metadata copy is reported as not copied", async () => {
    const initial = pairedStore();
    initial.live.products![0].metadata = { stripe_lookup_key: "pro_m" };
    const fake = fakeCatalog(initial);
    fake.fail((c) => c.side === "test" && c.method === "PATCH", 409, {
      code: "metadata_locked",
      message: "Metadata is locked.",
    });
    const h = cli(fake, { isTTY: true, confirms: [true, false] });
    const result = await h.run(["catalog", "promote"]);
    expect(result.stderr).toContain("Not copied: Metadata is locked.");
    expect(result.stderr).not.toContain("Not paired");
  });
});

describe("creem catalog promote: the real run's first page fails", () => {
  it("says the page may have written and how to see what live has now", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.fail((c) => c.path === "/v1/catalog/promote" && !c.dryRun, 504, {
      code: "gateway_timeout",
      message: "The page took too long.",
    });
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(4);
    const error = json(result.stderr).error;
    expect(error.status).toBe(504);
    expect(error.suggestion).toMatch(/may have written/);
    expect(error.suggestion).toMatch(/creem catalog promote --dry-run/);
  });

  it("a 4xx on the first page keeps its own suggestion: nothing was written", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.fail((c) => c.path === "/v1/catalog/promote" && !c.dryRun, 409, {
      code: "promote_in_progress",
      message: "Another promote is running.",
    });
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(4);
    expect(json(result.stderr).error.suggestion).not.toMatch(/may have written/);
  });
});

describe("creem catalog promote: product groups and discounts (ENG-3547)", () => {
  /** pairedStore's product, a keyless test group with it as member, and its keyless live namesake. */
  const groupStore = () => {
    const initial = pairedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        products: [{ id: "prod_t1", external_id: "pro" }],
      }),
    ];
    initial.live.productGroups = [productGroupJson("pg_l1", { name: "Plans", mode: "live" })];
    return initial;
  };

  it("sends --select product-groups= and discounts=, all or test ids", async () => {
    const initial = groupStore();
    initial.test.discounts = [discountJson("disc_t1", { code: "SAVE10" })];
    const fake = fakeCatalog(initial);
    const { run } = cli(fake);
    const result = await run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "product-groups=all",
      "--select",
      "discounts=disc_t1",
    ]);
    expect(fake.promotes()[0].body).toEqual({
      select: { product_groups: "all", discounts: ["disc_t1"] },
    });
    expect(
      json(result.stdout).preview.items.map((i: Json) => [i.kind, i.testId, i.result]),
    ).toEqual([
      ["product_group", "pg_t1", "needs_key"],
      ["discount", "disc_t1", "created"],
    ]);
    const bad = await run(["catalog", "promote", "--dry-run", "--json", "--select", "coupons=all"]);
    expect(bad.code).toBe(2);
    expect(json(bad.stderr).error.suggestion).toContain("--select product-groups=all");
    expect(json(bad.stderr).error.suggestion).toContain("--select discounts=all");
  });

  it("names every kind in its help", async () => {
    const help = await cli(fakeCatalog()).run(["catalog", "promote", "--help"]);
    expect(help.stdout).toContain("meters, products, product groups and discounts");
    expect(help.stdout).toContain("product-groups=");
    expect(help.stdout).toContain("discounts=");
  });

  it("pairs a keyless product group with a picked candidate through the groups' own writes, live first", async () => {
    const fake = fakeCatalog(groupStore());
    const h = cli(fake, {
      isTTY: true,
      // pick candidate 1, accept the proposed key, confirm the pair, confirm the real run
      choices: [{ action: "pair", liveId: "pg_l1" }],
      answers: [""],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote", "--select", "product-groups=all"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toMatch(/choose: pg_t1 "Plans" needs a key/);
    expect(h.asked[0]).toContain('1. pg_l1 "Plans" (no key)');
    expect(h.asked[1]).toBe("ask: Key for pg_t1 and pg_l1 [pg_t1]");
    expect(h.asked[3]).toMatch(/confirm: Promote to LIVE: 1 updated\?/);
    expect(fake.calls.some((c) => c.path.startsWith("/v1/meters"))).toBe(false);
    expect(fake.calls.filter((c) => c.method !== "GET").map(describeCall)).toEqual([
      "live POST /v1/catalog/promote dry_run",
      "live PATCH /v1/product-groups/pg_l1 dry_run",
      "test PATCH /v1/product-groups/pg_t1 dry_run",
      "live PATCH /v1/product-groups/pg_l1",
      "test PATCH /v1/product-groups/pg_t1",
      "live POST /v1/catalog/promote dry_run",
      "live POST /v1/catalog/promote",
    ]);
    expect(fake.writes()[0].body).toEqual({ external_id: "pg_t1" });
    expect(fake.stores.live.productGroups).toEqual([
      expect.objectContaining({
        id: "pg_l1",
        external_id: "pg_t1",
        products: [{ id: "prod_l1", external_id: "pro" }],
      }),
    ]);
  });

  /** A renamed test group (key plans-2) whose live namesake (key plans) still holds the product. */
  const renamedGroupStore = () => {
    const initial = groupStore();
    initial.test.productGroups[0].external_id = "plans-2";
    initial.live.productGroups[0] = productGroupJson("pg_l1", {
      name: "Plans",
      mode: "live",
      external_id: "plans",
      products: [{ id: "prod_l1", external_id: "pro" }],
    });
    return initial;
  };

  it("offers a renamed product group for re-pairing when its create is refused because live's namesake holds its products", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const preview = await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "product-groups=pg_t1",
    ]);
    // As the backend reports a refused write: the error and the candidates, no write_result.
    expect(json(preview.stdout).preview.items[0]).toMatchObject({
      kind: "product_group",
      liveId: null,
      result: "conflict",
      error: { code: "product_already_grouped" },
      candidates: [expect.objectContaining({ liveId: "pg_l1", externalId: "plans" })],
    });
    expect(json(preview.stdout).preview.items[0].writeResult).toBeUndefined();
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "pg_l1" }],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote", "--select", "product-groups=pg_t1"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toMatch(
      /choose: pg_t1 has no live match, but live has items with its name \("Plans"\), and its write is refused \(product_already_grouped\)\. Keep it as it is, or re-pair it/,
    );
    expect(h.asked[0]).toContain(
      "Keep it as it is: its write is refused (product_already_grouped)",
    );
    expect(h.asked[1]).toMatch(
      /confirm: Write the key plans-2 on LIVE pg_l1 \(currently plans\), then on TEST pg_t1 \(currently plans-2\)\?/,
    );
    // After the re-pair the group matches live: nothing is left to promote.
    expect(result.stdout).toContain("Every item is unchanged: nothing to promote.");
    expect(fake.stores.live.productGroups).toHaveLength(1);
    expect(fake.stores.live.productGroups[0].external_id).toBe("plans-2");
  });

  it("--yes stops before the real run on a renamed product group whose create is refused", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "product-groups=pg_t1",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stderr).error.message).toMatch(/may be renamed \(possible_rename\): pg_t1/);
    const suggestion: string = json(result.stderr).error.suggestion;
    expect(suggestion).toContain("creem catalog link");
    expect(suggestion).toContain("--create pg_t1 to leave it as it is");
    expect(suggestion).toContain("its write is refused (product_already_grouped)");
    // The select sent named only this group: leaving it out leaves nothing to promote.
    expect(suggestion).not.toContain("leave it out");
    expect(suggestion).not.toMatch(/\([^)]*\(/);
    expect(fake.realRuns()).toEqual([]);
  });

  it("leaves the group out of the --select way out and keeps every other kind, as the select sent it or as all of them", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const none = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(json(none.stderr).error.suggestion).toContain(
      "leave it out with --select meters=all --select products=all --select discounts=all.",
    );
    const some = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=prod_t1",
      "--select",
      "product-groups=all",
    ]);
    expect(json(some.stderr).error.suggestion).toContain(
      "leave it out with --select products=prod_t1 instead of your --select",
    );
  });

  /** A renamed meter (key api-calls-2) whose live create a guard refuses with a 409. */
  const refusedMeterStore = () => {
    const initial = pairedStore();
    initial.test.meters = [meter("t", { external_id: "api-calls-2" })];
    return initial;
  };

  it("--yes stops on any kind whose create a guard refuses and that has same-name candidates: a meter", async () => {
    const fake = fakeCatalog(refusedMeterStore());
    fake.refuse("mtr_t1", 409, "duplicate_name");
    const result = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    expect(result.code).toBe(4);
    expect(json(result.stdout).run).toBeNull();
    expect(json(result.stderr).error.message).toMatch(/may be renamed \(possible_rename\): mtr_t1/);
    expect(json(result.stderr).error.suggestion).toContain("--create mtr_t1 to leave it as it is");
    expect(fake.realRuns()).toEqual([]);
  });

  it("--yes --force --create <refused meter> writes the others and leaves the meter refused", async () => {
    const fake = fakeCatalog(refusedMeterStore());
    fake.refuse("mtr_t1", 409, "duplicate_name");
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--force",
      "--json",
      "--create",
      "mtr_t1",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stdout).run.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["mtr_t1", "conflict"],
      ["prod_t1", "updated"],
    ]);
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
  });

  it("--yes --force --create <refused id> leaves the refused group as it is and writes the others", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--force",
      "--json",
      "--select",
      "products=all",
      "--select",
      "product-groups=all",
      "--create",
      "pg_t1",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stdout).run.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["prod_t1", "updated"],
      ["pg_t1", "conflict"],
    ]);
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
    expect(fake.stores.live.productGroups).toHaveLength(1);
    expect(json(result.stderr).error.message).toContain("1 conflict");
  });

  it("--yes --create <refused id> without --force: the check holds the others back, as for any refused item", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=all",
      "--select",
      "product-groups=all",
      "--create",
      "pg_t1",
    ]);
    expect(result.code).toBe(4);
    expect(fake.realRuns()).toHaveLength(1);
    expect(json(result.stdout).run.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["prod_t1", "not_written"],
      ["pg_t1", "conflict"],
    ]);
    expect(fake.stores.live.products[0].name).toBe("Pro");
    expect(json(result.stderr).error.suggestion).toContain("--force");
  });

  it("names both ways out when --yes stops on a creatable and a refused rename", async () => {
    const initial = renamedGroupStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=prod_t5",
      "--select",
      "product-groups=all",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stderr).error.message).toMatch(/2 items may be renamed.*prod_t5, pg_t1/);
    const suggestion: string = json(result.stderr).error.suggestion;
    expect(suggestion).toContain("--create prod_t5 to create it in live");
    expect(suggestion).toContain("--create pg_t1 to leave it as it is");
    expect(fake.realRuns()).toEqual([]);
  });

  it("keeps a refused group as it is in a terminal, and the confirmed run writes the others", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const h = cli(fake, { isTTY: true, choices: [{ action: "skip" }], confirms: [true] });
    const result = await h.run([
      "catalog",
      "promote",
      "--select",
      "products=all",
      "--select",
      "product-groups=all",
    ]);
    expect(h.asked[0]).toContain(
      "Keep it as it is: its write is refused (product_already_grouped)",
    );
    expect(h.asked[1]).toMatch(
      /confirm: 1 item is refused .* promote the other 1 to LIVE \(1 updated\)\?/,
    );
    expect(fake.realRuns()[0].body).toMatchObject({ force: true });
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("creem catalog link --kind product-group");
    // Decided in a terminal already: the hint doesn't send the merchant back to one.
    expect(result.stderr).not.toContain("in a terminal to decide");
  });

  it("names the re-pair after a dry run that ends with a refused rename", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "product-groups=all",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stderr).error.suggestion).toContain(
      "re-pair it with creem catalog link --kind product-group, or run creem catalog promote in a terminal to decide",
    );
  });

  it("never takes a write refused as failed (a 400) for a rename, candidates or not", async () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    const fake = fakeCatalog(initial);
    fake.refuse("prod_t5", 400, "validation_error");
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=prod_t5",
    ]);
    expect(json(result.stdout).preview.items[0]).toMatchObject({
      result: "failed",
      liveId: null,
      candidates: [expect.objectContaining({ liveId: "prod_l5" })],
    });
    expect(json(result.stderr).error.message).not.toContain("may be renamed");
    expect(fake.realRuns()).toHaveLength(1);
  });

  it("still offers a product group whose create would just add a second one (the possible_rename warning)", async () => {
    const initial = groupStore();
    initial.test.productGroups[0].external_id = "plans-2";
    initial.live.productGroups[0].external_id = "plans";
    const fake = fakeCatalog(initial);
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "pair", liveId: "pg_l1" }],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote", "--select", "product-groups=pg_t1"]);
    expect(result.code).toBe(0);
    expect(h.asked[0]).toContain("Create a new live product group with its key");
    expect(fake.stores.live.productGroups).toHaveLength(1);
    expect(fake.stores.live.productGroups[0].external_id).toBe("plans-2");
  });

  it("links and unlinks a product group through its own writes", async () => {
    const fake = fakeCatalog(groupStore());
    const { run } = cli(fake);
    const linked = await run([
      "catalog",
      "link",
      "--kind",
      "product-group",
      "--test",
      "pg_t1",
      "--live",
      "pg_l1",
      "--key",
      "plans",
      "--yes",
      "--json",
    ]);
    expect(linked.code).toBe(0);
    expect(json(linked.stdout)).toMatchObject({
      kind: "product_group",
      key: "plans",
      live: { id: "pg_l1", result: "updated" },
      test: { id: "pg_t1", result: "updated" },
    });
    expect(fake.writes().map(describeCall)).toEqual([
      "live PATCH /v1/product-groups/pg_l1",
      "test PATCH /v1/product-groups/pg_t1",
    ]);
    const unlinked = await run([
      "catalog",
      "unlink",
      "--kind",
      "product-group",
      "--live",
      "pg_l1",
      "--yes",
    ]);
    expect(unlinked.code).toBe(0);
    expect(unlinked.stdout).toContain("LIVE pg_l1: updated (key plans cleared)");
    await run([
      "catalog",
      "link",
      "--kind",
      "product-group",
      "--test",
      "pg_t1",
      "--live",
      "pg_l1",
      "--key",
      "plans",
      "--yes",
    ]);
    const unlinkedJson = await run([
      "catalog",
      "unlink",
      "--kind",
      "product-group",
      "--live",
      "pg_l1",
      "--yes",
      "--json",
    ]);
    expect(json(unlinkedJson.stdout)).toEqual({
      kind: "product_group",
      previousKey: "plans",
      live: { id: "pg_l1", result: "updated" },
    });
    expect(fake.stores.live.productGroups[0].external_id).toBeNull();
  });

  it("says a blocked product group waits for its member product", async () => {
    const initial = groupStore();
    initial.test.products!.push(sideProduct("test", "prod_t9", { name: "Seats" }));
    initial.test.productGroups[0] = productGroupJson("pg_t1", {
      name: "Plans",
      external_id: "plans",
      products: [{ id: "prod_t9", external_id: null }],
    });
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "product-groups=all",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stdout).run.items[0]).toMatchObject({
      kind: "product_group",
      result: "blocked",
      blockedBy: { kind: "product", testId: "prod_t9" },
    });
    expect(json(result.stderr).error.suggestion).toContain(
      "a product group or discount waits for its products",
    );
  });

  it("says a blocked discount waits for its product", async () => {
    const initial = pairedStore();
    initial.test.products!.push(sideProduct("test", "prod_t9", { name: "Seats" }));
    initial.test.discounts = [
      discountJson("disc_t1", { code: "SEATS", applies_to_products: ["prod_t9"] }),
    ];
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "discounts=all",
    ]);
    expect(result.code).toBe(4);
    expect(json(result.stdout).run.items[0]).toMatchObject({
      kind: "discount",
      result: "blocked",
      blockedBy: { kind: "product", testId: "prod_t9" },
    });
    expect(json(result.stderr).error.suggestion).toContain(
      "a product group or discount waits for its products",
    );
  });

  it("an expired discount that live doesn't have stays out of the exit code, and a live one keeps its expiry", async () => {
    const initial = pairedStore();
    initial.test.discounts = [
      discountJson("disc_t1", { code: "OLD", expiry_date: "2020-01-01T00:00:00.000Z" }),
      discountJson("disc_t2", { code: "GONE", expiry_date: "2020-01-01T00:00:00.000Z" }),
    ];
    initial.live.discounts = [discountJson("disc_l2", { code: "gone" })];
    const fake = fakeCatalog(initial);
    const named = await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "discounts=disc_t1,disc_t2",
    ]);
    const items = json(named.stdout).preview.items;
    expect(items[0]).toMatchObject({
      testId: "disc_t1",
      result: "not_written",
      error: { code: "expired_not_in_live" },
    });
    expect(items[1].writeResult.warnings).toEqual([
      expect.objectContaining({ code: "expiry_not_promoted", path: "expiry_date" }),
    ]);
    expect(named.code).toBe(0);
    // Under "all" an expired discount live doesn't have is left out.
    const all = await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "discounts=all",
    ]);
    expect(json(all.stdout).preview.items.map((i: Json) => i.testId)).toEqual(["disc_t2"]);
  });

  it("updates a discount or group that differs only in a field promote writes", async () => {
    const initial = pairedStore();
    initial.test.discounts = [
      discountJson("disc_t1", {
        code: "SAVE10",
        name: "Save 10",
        expiry_date: "2999-01-01T00:00:00.000Z",
        max_redemptions: 5,
        duration: "repeating",
        duration_in_months: 3,
        applies_to_products: ["prod_t1"],
      }),
    ];
    initial.live.discounts = [
      discountJson("disc_l1", {
        code: "save10",
        name: "Save 10",
        duration: "repeating",
        duration_in_months: 2,
      }),
    ];
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        external_id: "plans",
        upgrade_behavior: "proration-charge-immediately",
      }),
    ];
    initial.live.productGroups = [
      productGroupJson("pg_l1", { name: "Plans", mode: "live", external_id: "plans" }),
    ];
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "product-groups=all",
      "--select",
      "discounts=all",
    ]);
    const items = json(result.stdout).preview.items;
    expect(items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["pg_t1", "updated"],
      ["disc_t1", "updated"],
    ]);
    expect(items[0].writeResult.changes.map((c: Json) => c.path)).toEqual(["upgrade_behavior"]);
    expect(items[1].writeResult.changes.map((c: Json) => c.path).sort()).toEqual([
      "applies_to_products",
      "duration_in_months",
      "expiry_date",
      "max_redemptions",
    ]);
  });

  it("a group with an upgrade_behavior the API doesn't take fails its write (400)", async () => {
    const initial = pairedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        external_id: "plans",
        upgrade_behavior: "immediate",
      }),
    ];
    const fake = fakeCatalog(initial);
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--select",
      "product-groups=all",
    ]);
    expect(json(result.stdout).preview.items[0]).toMatchObject({
      testId: "pg_t1",
      result: "failed",
      error: { status: 400, code: "validation_error" },
    });
  });

  it("sends --data's select.productGroups (camelCase, as --data takes) as select.product_groups", async () => {
    const fake = fakeCatalog(groupStore());
    await cli(fake).run([
      "catalog",
      "promote",
      "--dry-run",
      "--json",
      "--data",
      JSON.stringify({ select: { productGroups: ["pg_t1"], discounts: "all" } }),
    ]);
    expect(fake.promotes()[0].body).toEqual({
      select: { product_groups: ["pg_t1"], discounts: "all" },
    });
  });

  it("names the group's own get command when a pairing write gets no clear answer", async () => {
    const fake = fakeCatalog(groupStore());
    fake.fail(
      (c) => c.method === "PATCH" && c.path === "/v1/product-groups/pg_l1" && !c.dryRun,
      500,
      { code: "internal_error" },
    );
    const result = await cli(fake).run([
      "catalog",
      "link",
      "--kind",
      "product-group",
      "--test",
      "pg_t1",
      "--live",
      "pg_l1",
      "--key",
      "plans",
      "--yes",
      "--json",
    ]);
    expect(json(result.stderr).error.suggestion).toContain("creem product-groups get");
    expect(json(result.stderr).error.suggestion).not.toContain("creem products get");
  });

  it("asks a key question only for kinds paired by key: never for a discount", () => {
    expect(pairKindOf("product_group")).toBe("product_group");
    expect(pairKindOf("discount")).toBeNull();
  });

  it("reports a discount's live-only key as a conflict and never reads it as a product", async () => {
    const initial = pairedStore();
    initial.test.discounts = [discountJson("disc_t1", { code: "SAVE10" })];
    initial.live.discounts = [discountJson("disc_l1", { code: "save10", external_id: "save10" })];
    const fake = fakeCatalog(initial);
    const h = cli(fake, { isTTY: true });
    const result = await h.run(["catalog", "promote", "--select", "discounts=all"]);
    expect(result.code).toBe(4);
    expect(result.stdout).toMatch(/discount\s+disc_t1 → disc_l1\s+conflict/);
    expect(result.stdout).toContain("live_external_id_not_in_test");
    expect(h.asked).toEqual([]);
    expect(fake.calls.filter((c) => c.method === "GET")).toEqual([]);
  });
});

describe("creem catalog promote: hints that can be followed (ENG-3551)", () => {
  /** pairedStore's product, a keyed test group and its live namesake (another key) holding the product. */
  const renamedGroupStore = () => {
    const initial = pairedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        external_id: "plans-2",
        products: [{ id: "prod_t1", external_id: "pro" }],
      }),
    ];
    initial.live.productGroups = [
      productGroupJson("pg_l1", {
        name: "Plans",
        mode: "live",
        external_id: "plans",
        products: [{ id: "prod_l1", external_id: "pro" }],
      }),
    ];
    return initial;
  };

  /** Two renamed meters (keys api-calls-2 and events-2) whose creates a guard refuses. */
  const twoRefusedMeters = () => {
    const initial = pairedStore();
    initial.test.meters = [
      meter("t", { external_id: "api-calls-2" }),
      meterJson("mtr_t2", { external_id: "events-2", name: "Events", event_name: "event" }),
    ];
    initial.live.meters = [
      meter("l"),
      meterJson("mtr_l2", { external_id: "events", name: "Events", event_name: "event" }),
    ];
    return initial;
  };

  /** The `--select` flags of a hint's "leave … out with" way, as argv. */
  const selectWayOut = (suggestion: string): string[] => {
    const match = /leave (?:it|them) out with ((?:--select \S+ ?)+)/.exec(suggestion);
    if (!match) throw new Error(`no --select way out in: ${suggestion}`);
    return match[1]
      .trim()
      .split(" ")
      .map((flag) => flag.replace(/[.;,]$/, ""));
  };

  /** pairedStore plus a product rename promote can create (prod_t5, key starter-2) and a refused paired meter. */
  const renameAndRefusedStore = () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    return initial;
  };

  it("adds the force note to every way when another refused item stays in the run, and each way then gets past the stop", async () => {
    const fake = fakeCatalog(renameAndRefusedStore());
    fake.refuse("mtr_t1", 409, "meter_in_use", "An active product prices the meter.");
    const { run } = cli(fake);
    const stopped = await run(["catalog", "promote", "--yes", "--json"]);
    expect(stopped.code).toBe(4);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(suggestion).toContain(
      "pass --create prod_t5 to create it in live, and add --force to write the others",
    );
    expect(suggestion).toMatch(
      /leave it out with --select [^;]*, and add --force to write the others/,
    );
    const created = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--force",
      "--create",
      "prod_t5",
    ]);
    expect(json(created.stdout).run.items.find((i: Json) => i.testId === "prod_t5").result).toBe(
      "created",
    );
    const leftOut = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--force",
      ...selectWayOut(suggestion),
    ]);
    expect(json(leftOut.stdout).run).not.toBeNull();
    expect(fake.realRuns()).toHaveLength(2);
  });

  it("after --data, puts force in the select way's --data when a refused item stays, and asks to keep --create", async () => {
    const initial = renameAndRefusedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        external_id: "plans-2",
        products: [{ id: "prod_t1", external_id: "pro" }],
      }),
    ];
    initial.live.productGroups = [
      productGroupJson("pg_l1", {
        name: "Plans",
        mode: "live",
        external_id: "plans",
        products: [{ id: "prod_l1", external_id: "pro" }],
      }),
    ];
    const fake = fakeCatalog(initial);
    fake.refuse("mtr_t1", 409, "meter_in_use", "An active product prices the meter.");
    const stopped = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--data",
      JSON.stringify({ select: { meters: "all", products: "all", productGroups: "all" } }),
      "--create",
      "pg_t1",
    ]);
    expect(stopped.code).toBe(4);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(suggestion).toMatch(
      /leave it out with --data '[^']*"force":true[^']*' \(keep your --create flags\)/,
    );
  });

  it("names what a left-out meter blocks", async () => {
    const initial = pairedStore();
    initial.test.meters!.push(
      meterJson("mtr_t5", { external_id: "events-2", name: "Events", event_name: "event" }),
    );
    initial.live.meters!.push(
      meterJson("mtr_l5", { external_id: "events", name: "Events", event_name: "event" }),
    );
    const fake = fakeCatalog(initial);
    const stopped = await cli(fake).run(["catalog", "promote", "--yes", "--json"]);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(json(stopped.stderr).error.message).toMatch(/possible_rename\): mtr_t5/);
    expect(suggestion).toContain(
      "anything that names it (a product priced by a meter, a product group or discount) stays blocked",
    );
  });

  it("says the select way replaces a --select sent, and that what names a left-out product stays blocked", async () => {
    const fake = fakeCatalog(renameAndRefusedStore());
    const stopped = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=all",
    ]);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(suggestion).toContain(
      "leave it out with --select products=prod_t1 instead of your --select",
    );
    expect(suggestion).toContain(
      "anything that names it (a product group or discount) stays blocked",
    );
    expect(suggestion).not.toContain("--force");
  });

  it("after --data, suggests only what --data takes: no --select or --force flag, and each way gets past the stop", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const { run } = cli(fake);
    const data = { select: { products: "all", productGroups: "all" } };
    const stopped = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--data",
      JSON.stringify(data),
    ]);
    expect(stopped.code).toBe(4);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(suggestion).not.toMatch(/--select|--force/);
    expect(suggestion).toContain("--create pg_t1 to leave it as it is");
    expect(suggestion).toContain('"force": true');
    expect(suggestion).toContain(`leave it out with --data '{"select":{"products":"all"}}'`);
    // Both ways run: leaving the group out, and --create with force in --data.
    const leftOut = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--data",
      JSON.stringify({ select: { products: "all" } }),
    ]);
    expect(leftOut.code).toBe(0);
    const created = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--create",
      "pg_t1",
      "--data",
      JSON.stringify({ ...data, force: true }),
    ]);
    expect(json(created.stdout).run.items.map((i: Json) => [i.testId, i.result])).toEqual([
      ["prod_t1", "unchanged"],
      ["pg_t1", "conflict"],
    ]);
  });

  it("never says to add --force when --force is set", async () => {
    const fake = fakeCatalog(renamedGroupStore());
    const result = await cli(fake).run([
      "catalog",
      "promote",
      "--yes",
      "--force",
      "--json",
      "--select",
      "products=all",
      "--select",
      "product-groups=all",
    ]);
    const suggestion: string = json(result.stderr).error.suggestion;
    expect(suggestion).toContain("--create pg_t1 to leave it as it is");
    expect(suggestion).not.toContain("--force");
  });

  it("gives two refused renames of one kind one way out that gets past both", async () => {
    const fake = fakeCatalog(twoRefusedMeters());
    fake.refuse("mtr_t1", 409, "duplicate_name");
    fake.refuse("mtr_t2", 409, "duplicate_name");
    const { run } = cli(fake);
    const stopped = await run(["catalog", "promote", "--yes", "--json"]);
    expect(stopped.code).toBe(4);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(suggestion).toContain(
      "--create mtr_t1 --create mtr_t2 to leave them as they are, since their writes are refused (duplicate_name), and add --force to write the others",
    );
    // No meter is left once both are out: the way out drops the kind.
    expect(selectWayOut(suggestion)).toEqual([
      "--select",
      "products=all",
      "--select",
      "product-groups=all",
      "--select",
      "discounts=all",
    ]);
    const leftOut = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      ...selectWayOut(suggestion),
    ]);
    expect(leftOut.code).toBe(0);
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
    const created = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--force",
      "--create",
      "mtr_t1",
      "--create",
      "mtr_t2",
    ]);
    expect(json(created.stdout).run).not.toBeNull();
  });

  it("never suggests a --select that names another undecided rename", async () => {
    const initial = renamedGroupStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    const fake = fakeCatalog(initial);
    const { run } = cli(fake);
    const stopped = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=prod_t1,prod_t5",
      "--select",
      "product-groups=all",
    ]);
    expect(stopped.code).toBe(4);
    const suggestion: string = json(stopped.stderr).error.suggestion;
    expect(selectWayOut(suggestion)).toEqual(["--select", "products=prod_t1"]);
    const leftOut = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      ...selectWayOut(suggestion),
    ]);
    expect(leftOut.code).toBe(0);
    expect(fake.realRuns()).toHaveLength(1);
  });

  it("after --yes --create <refused ids>, the hint doesn't send the merchant to a terminal, and re-pair agrees in number", async () => {
    const fake = fakeCatalog(twoRefusedMeters());
    fake.refuse("mtr_t1", 409, "duplicate_name");
    fake.refuse("mtr_t2", 409, "duplicate_name");
    const { run } = cli(fake);
    const forced = await run([
      "catalog",
      "promote",
      "--yes",
      "--force",
      "--json",
      "--create",
      "mtr_t1",
      "--create",
      "mtr_t2",
    ]);
    expect(forced.code).toBe(4);
    const hint: string = json(forced.stderr).error.suggestion;
    expect(hint).toContain(
      "mtr_t1, mtr_t2 may be renamed, and their writes are refused: re-pair them with creem catalog link --kind meter.",
    );
    expect(hint).not.toContain("in a terminal");
    const preview = await run(["catalog", "promote", "--dry-run", "--json"]);
    expect(json(preview.stderr).error.suggestion).toContain(
      "re-pair them with creem catalog link --kind meter, or run creem catalog promote in a terminal to decide.",
    );
  });

  it("names the missing scope's way out on a 403: the kinds the key can still promote", async () => {
    const fake = fakeCatalog(pairedStore());
    fake.fail((c) => c.path === "/v1/catalog/promote", 403, {
      statusCode: 403,
      message: "API key does not have the required scopes for this endpoint: discounts:write",
      error: "Forbidden",
    });
    const { run } = cli(fake);
    const all = await run(["catalog", "promote", "--dry-run", "--json"]);
    expect(all.code).toBe(3);
    const error = json(all.stderr).error;
    expect(error.status).toBe(403);
    expect(error.message).toContain("discounts:write");
    expect(error.suggestion).toContain(
      "--select meters=all --select products=all --select product-groups=all",
    );
    const some = await run([
      "catalog",
      "promote",
      "--yes",
      "--json",
      "--select",
      "products=prod_t1",
      "--select",
      "discounts=all",
    ]);
    expect(json(some.stderr).error.suggestion).toContain("--select products=prod_t1");
    expect(json(some.stderr).error.suggestion).not.toContain("--select discounts");
  });
});

describe("creem catalog promote, interactive: refused renames and key questions (ENG-3551)", () => {
  /** Records each environment a client is asked for, so a test-key prompt shows. */
  const tracked = (fake: ReturnType<typeof fakeCatalog>) => {
    const environments: string[] = [];
    return {
      environments,
      clientFor: async (environment: "test" | "live") => {
        environments.push(environment);
        return environment === "live" ? fake.live : fake.test;
      },
    };
  };

  it("keeps a refused meter rename as it is without asking for the test key, and asks a question that fits", async () => {
    const initial = pairedStore();
    initial.test.meters = [meter("t", { external_id: "api-calls-2" })];
    const fake = fakeCatalog(initial);
    fake.refuse("mtr_t1", 409, "duplicate_name");
    const keys = tracked(fake);
    const h = cli(fake, {
      isTTY: true,
      clientFor: keys.clientFor as CliContext["clientFor"],
      choices: [{ action: "skip" }],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote"]);
    expect(h.asked[0]).toContain(
      'choose: mtr_t1 has no live match, but live has items with its name ("API calls"), and its write is refused (duplicate_name). Keep it as it is, or re-pair it with one of them?',
    );
    expect(h.asked[0]).not.toContain("Create it");
    expect(h.asked[0]).toContain("Keep it as it is: its write is refused (duplicate_name)");
    expect(keys.environments).not.toContain("test");
    expect(fake.realRuns()[0].body).toMatchObject({ force: true });
    expect(fake.stores.live.products[0].name).toBe("Pro Plan");
    expect(result.code).toBe(4);
  });

  it("re-pairs a refused product rename: the test item is read once the merchant picks, and the next dry run pairs it", async () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t5", { name: "Starter", external_id: "starter-2" }),
    );
    initial.live.products!.push(
      sideProduct("live", "prod_l5", { name: "Starter", external_id: "starter" }),
    );
    const fake = fakeCatalog(initial);
    fake.refuse("prod_t5", 409, "duplicate_name", "duplicate_name", { createOnly: true });
    // How many questions were asked when the test client was first asked for.
    let askedBeforeTest = -1;
    const h = cli(fake, {
      isTTY: true,
      clientFor: (async (environment: "test" | "live") => {
        if (environment === "test" && askedBeforeTest < 0) askedBeforeTest = h.asked.length;
        return environment === "live" ? fake.live : fake.test;
      }) as CliContext["clientFor"],
      choices: [{ action: "pair", liveId: "prod_l5" }],
      confirms: [true, true],
    });
    const result = await h.run(["catalog", "promote", "--select", "products=all"]);
    // The test item is read after the pick, never to ask the question.
    expect(askedBeforeTest).toBe(1);
    expect(h.asked[0]).toContain("prod_t5 has no live match");
    expect(h.asked[0]).toContain('Re-pair: 1. prod_l5 "Starter" (key starter)');
    expect(h.asked[1]).toBe(
      "confirm: Write the key starter-2 on LIVE prod_l5 (currently starter), then on TEST prod_t5 (currently starter-2)?",
    );
    expect(h.asked[2]).toBe("confirm: Promote to LIVE: 1 updated, 1 unchanged?");
    expect(result.code).toBe(0);
    expect(fake.stores.live.products.find((p) => p.id === "prod_l5")!.external_id).toBe(
      "starter-2",
    );
  });

  it("says what a test-only key does for a keyless group whose live namesake holds its products, and the next dry run asks again", async () => {
    const initial = pairedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        products: [{ id: "prod_t1", external_id: "pro" }],
      }),
    ];
    initial.live.productGroups = [
      productGroupJson("pg_l1", {
        name: "Plans",
        mode: "live",
        products: [{ id: "prod_l1", external_id: "pro" }],
      }),
    ];
    const fake = fakeCatalog(initial);
    const h = cli(fake, {
      isTTY: true,
      choices: [{ action: "test-only" }, { action: "skip" }],
      answers: [""],
      confirms: [true],
    });
    const result = await h.run(["catalog", "promote", "--select", "product-groups=all"]);
    expect(h.asked[0]).toMatch(/^choose: pg_t1 "Plans" needs a key/);
    expect(h.asked[0]).not.toContain("so promote plans it as a new live product group");
    expect(h.asked[0]).toContain(
      "No live match: give pg_t1 a key on test only. Promote can't create it while pg_l1 holds its products: the next dry run refuses it and asks again",
    );
    expect(h.asked[1]).toBe("ask: Key for pg_t1 [pg_t1]");
    expect(h.asked[2]).toBe("confirm: Write the key pg_t1 on TEST pg_t1 (no key)?");
    expect(h.asked[3]).toContain(
      'choose: pg_t1 has no live match, but live has items with its name ("Plans"), and its write is refused (product_already_grouped)',
    );
    expect(fake.stores.test.productGroups[0].external_id).toBe("pg_t1");
    expect(fake.stores.live.productGroups).toHaveLength(1);
    expect(result.code).toBe(4);
  });

  it("still offers every choice for a keyless group when the live key can't read live's groups (products:write without read)", async () => {
    const initial = pairedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        products: [{ id: "prod_t1", external_id: "pro" }],
      }),
    ];
    initial.live.productGroups = [
      productGroupJson("pg_l1", {
        name: "Plans",
        mode: "live",
        products: [{ id: "prod_l1", external_id: "pro" }],
      }),
    ];
    const fake = fakeCatalog(initial);
    fake.fail(
      (call) =>
        call.side === "live" && call.method === "GET" && call.path === "/v1/product-groups/pg_l1",
      403,
      { status: 403, error: "Forbidden", message: ["Missing scope: products:read"] },
    );
    const h = cli(fake, { isTTY: true, choices: [{ action: "skip" }] });
    const result = await h.run(["catalog", "promote", "--select", "product-groups=all"]);
    expect(h.asked[0]).toMatch(/^choose: pg_t1 "Plans" needs a key/);
    expect(h.asked[0]).toContain("Skip for now");
    expect(h.asked[0]).toContain(
      "No live match: give pg_t1 a key on test only. Promote plans it as a new live product group, unless a live group already holds its products: then the next dry run refuses it and asks again",
    );
    expect(result.code).toBe(4);
  });

  it("keeps the test-only label of a keyless group whose namesake holds none of its products", async () => {
    const initial = pairedStore();
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        products: [{ id: "prod_t1", external_id: "pro" }],
      }),
    ];
    initial.live.productGroups = [productGroupJson("pg_l1", { name: "Plans", mode: "live" })];
    const fake = fakeCatalog(initial);
    const h = cli(fake, { isTTY: true, choices: [{ action: "skip" }] });
    await h.run(["catalog", "promote", "--select", "product-groups=all"]);
    expect(h.asked[0]).toContain(
      "No live match: give pg_t1 a key on test only, so promote plans it as a new live product group",
    );
  });

  it("never asks a key question for a discount, whatever its item says", async () => {
    const initial = pairedStore();
    initial.test.discounts = [
      discountJson("disc_t1", { code: "SAVE10" }),
      discountJson("disc_t2", { code: "SAVE20", external_id: "save20-2" }),
    ];
    const fake = fakeCatalog(initial);
    const candidate = {
      live_id: "disc_l9",
      external_id: null,
      name: "Save",
      status: "active",
      differences: [],
    };
    // As if promote answered a discount like a keyed kind: needs_key, and a possible_rename.
    fake.editItems((item) =>
      item.test_id === "disc_t1"
        ? { ...item, result: "needs_key", candidates: [candidate], proposed_external_id: "disc_t1" }
        : item.test_id === "disc_t2"
          ? {
              ...item,
              candidates: [candidate],
              write_result: {
                ...item.write_result,
                warnings: [{ code: "possible_rename", path: "external_id" }],
              },
            }
          : item,
    );
    const h = cli(fake, { isTTY: true, confirms: [true] });
    const result = await h.run(["catalog", "promote", "--select", "discounts=all"]);
    expect(h.asked).toEqual(["confirm: Promote to LIVE: 1 created?"]);
    expect(fake.calls.filter((c) => c.method !== "POST")).toEqual([]);
    expect(result.code).toBe(4);
  });

  it("says a group blocked by a member product whose write is refused waits for that write, and leaves the group out", async () => {
    const initial = pairedStore();
    initial.test.products!.push(
      sideProduct("test", "prod_t3", { name: "Seats", external_id: "seats" }),
    );
    initial.test.productGroups = [
      productGroupJson("pg_t1", {
        name: "Plans",
        external_id: "plans",
        products: [{ id: "prod_t3", external_id: "seats" }],
      }),
    ];
    const fake = fakeCatalog(initial);
    fake.refuse("prod_t3", 409, "guard_refused");
    const h = cli(fake, { isTTY: true, confirms: [true] });
    const result = await h.run([
      "catalog",
      "promote",
      "--select",
      "products=all",
      "--select",
      "product-groups=all",
    ]);
    expect(result.stdout).toMatch(/product_group\s+pg_t1\s+blocked by product prod_t3/);
    expect(h.asked).toEqual([
      "confirm: 1 item is refused (conflict or failed) and stays out; promote the other 1 to LIVE (1 updated)?",
    ]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain(
      "If the item it names is refused (conflict or failed), fix that first",
    );
    expect(result.stderr).toContain("it may need a key, its own meter, or --force");
    expect(fake.stores.live.productGroups).toEqual([]);
  });
});

describe("creem catalog link --kind product-group without --live (ENG-3551)", () => {
  it("writes the key on the test group alone, through the test client", async () => {
    const initial = pairedStore();
    initial.test.productGroups = [productGroupJson("pg_t1", { name: "Plans" })];
    const fake = fakeCatalog(initial);
    const environments: string[] = [];
    const { run } = cli(fake, {
      clientFor: (async (environment: "test" | "live") => {
        environments.push(environment);
        return environment === "live" ? fake.live : fake.test;
      }) as CliContext["clientFor"],
    });
    const result = await run([
      "catalog",
      "link",
      "--kind",
      "product-group",
      "--test",
      "pg_t1",
      "--key",
      "plans",
      "--yes",
      "--json",
    ]);
    expect(result.code).toBe(0);
    expect(environments).toEqual(["test"]);
    expect(json(result.stdout)).toEqual({
      kind: "product_group",
      key: "plans",
      live: null,
      test: { id: "pg_t1", result: "updated" },
    });
    expect(fake.writes().map(describeCall)).toEqual(["test PATCH /v1/product-groups/pg_t1"]);
    expect(fake.stores.test.productGroups[0].external_id).toBe("plans");
  });
});
