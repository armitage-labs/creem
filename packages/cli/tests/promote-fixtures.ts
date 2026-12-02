import { Creem } from "creem";
import { HTTPClient } from "creem/lib/http";
import { vi } from "vitest";
import { productJson } from "./migrate-fixtures";

/**
 * Test double for `creem catalog promote`, `link` and `unlink` (ENG-2437).
 *
 * One store with a test and a live side, behind the real SDK (its HTTP
 * transport is replaced): `test-api.creem.io` is the test side,
 * `api.creem.io` the live side. It answers in the API's snake_case shapes:
 *
 * - `GET /v1/products/{id}`, `GET /v1/products/search?external_id=`,
 *   `GET /v1/meters/{id}`, `GET /v1/product-groups/{id}`;
 * - `PATCH /v1/products/{id}`, `PATCH /v1/meters/{id}` and
 *   `PATCH /v1/product-groups/{id}`, with `?dry_run=true`
 *   (a copy of the side, thrown away), `409` `external_id_taken`, and a
 *   product's features replaced per type, a feature left out of its type's set
 *   removed (ADR § 2.9);
 * - `POST /v1/catalog/promote` on live (`400` `live_only` on test), modelled on
 *   the backend's planner (pugpay #4299, `promote-planner.ts`,
 *   `promote-candidates.ts`, `promote-feature-pairing.ts`): items paired by
 *   `external_id`, `needs_key` with ranked candidates and the test id as the
 *   proposed key, `feature_candidates`, `possible_rename`, the
 *   `live_metadata_not_in_test` conflict with `details.keys`, `blocked` by a
 *   meter, `not_written` (`archived_not_in_live`, `promote_check_failed`,
 *   `changed_since_check`), the check before the first write with
 *   `validation` and `force`, and pages of `pageSize` items with
 *   `next_cursor`, bound to `select` and `dry_run`;
 * - product groups (ENG-2435, ENG-3547): paired by `external_id` like the
 *   others, `needs_key` and `possible_rename` with candidates, `blocked` by a
 *   member product that won't reach live, members sent by their products'
 *   keys, an item that names a new meter or product the run doesn't write
 *   (refused, blocked or not written) `blocked` by it, at run time too
 *   (ENG-3551), and the write's `409` `product_already_grouped` when another live
 *   group holds a member (a refused item keeps its candidates, as the
 *   backend's report does); discounts matched by `code` (ignoring case), with
 *   the `live_external_id_not_in_test` conflict, `blocked` by a product of
 *   `applies_to_products` that won't reach live, and an expired test discount
 *   (`expiry_date` in the past) left out of `"all"`, `not_written`
 *   `expired_not_in_live` when named and live lacks its code, else written
 *   without its expiry (`expiry_not_promoted`);
 * - a product's `usage_prices` sent by the meter's key (`meter_external_id`)
 *   and resolved to the live meter by the upsert, cleared on live when test
 *   has none, compared as a whole; a custom billing period's
 *   `recurring_interval` and `recurring_interval_count`; the warnings
 *   `feature_type_not_promoted` (a `file` feature) and the export's file flags
 *   (`flagFiles`).
 *
 * Known limits: the `reference_planned` / `reference_not_found` warnings of a
 * usage price whose meter the same run creates are not modelled; neither are
 * a group's chain and cycle conflicts and a discount's `external_id_taken`;
 * a product with a file the export flagged (`flagFiles`) is written with one
 * warning per file here, where the backend fails it (`file_location_invalid`,
 * `file_missing`); the check
 * runs every write in one rolled-back pass (`checkBatches` only adds pages
 * without items), not per layer; pages are cut by item count, not time;
 * selected groups that hand a product to one another in the same run are not
 * modelled either (the first write answers `product_already_grouped`).
 */

type Json = Record<string, any>;
export type Side = "test" | "live";
export interface Catalog {
  meters: Json[];
  products: Json[];
  productGroups: Json[];
  discounts: Json[];
}
export interface CatalogCall {
  side: Side;
  method: string;
  path: string;
  query: string;
  body?: Json;
  /** Sent with `?dry_run=true`. */
  dryRun?: boolean;
}

const now = "2026-11-23T12:00:00.000Z";

/** A stored meter as the API returns it. */
export function meterJson(id: string, fields: Json = {}): Json {
  return {
    id,
    store_id: "sto_1",
    name: id,
    event_name: `${id}.used`,
    aggregation: "count",
    aggregation_property: null,
    filter: { conjunction: "and", clauses: [] },
    unit_label: "units",
    status: "active",
    external_id: null,
    locked: false,
    created_at: now,
    updated_at: now,
    ...fields,
  };
}

/** A stored product group as the API returns it; `products` are its members, `{ id, external_id }`. */
export function productGroupJson(id: string, fields: Json = {}): Json {
  return {
    id,
    mode: "test",
    object: "product_group",
    name: id,
    description: null,
    external_id: null,
    products: [],
    upgrades_enabled: false,
    upgrade_behavior: null,
    upsells_enabled: false,
    is_active: true,
    created_at: now,
    updated_at: now,
    ...fields,
  };
}

/** A stored discount, with the fields promote reads. */
export function discountJson(id: string, fields: Json = {}): Json {
  return {
    id,
    code: id.toUpperCase(),
    name: id,
    type: "percentage",
    percentage: 10,
    external_id: null,
    status: "active",
    expiry_date: null,
    applies_to_products: [],
    ...fields,
  };
}

/** A product of one side as the API returns it; its description defaults to its name, so a test and a live copy compare equal. */
export function sideProduct(side: Side, id: string, fields: Json = {}): Json {
  return productJson(id, { mode: side, description: fields.name ?? "Product", ...fields });
}

/** A stored product feature. */
export function featureJson(
  id: string,
  type: "customerCredits" | "licenseKey" | "custom",
  description: string,
  fields: Json = {},
): Json {
  const settings: Json =
    type === "customerCredits"
      ? { customer_credits: { amount: "100" } }
      : type === "licenseKey"
        ? { license_key: { activation_limit: 1, expiry: null } }
        : { private_note: `${description} note` };
  return { id, type, description, external_id: null, ...settings, ...fields };
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Json,
  ) {
    super(String(body.code ?? status));
  }
}
const apiError = (status: number, code: string, message = code, details?: Json) =>
  new ApiError(status, { code, message, ...(details ? { details } : {}) });

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const changesOf = (before: Json, after: Json, fields: string[]): Json[] =>
  fields
    .filter((field) => !same(before[field], after[field]))
    .map((path) => ({ path, from: before[path] ?? null, to: after[path] ?? null }));

/** The settings field of each feature type promote copies (`promote-feature-pairing.ts`). */
const FEATURE_SETTINGS: Record<string, string> = {
  customerCredits: "customer_credits",
  licenseKey: "license_key",
  custom: "private_note",
};

/**
 * Applies a product write's `features` entries like the API (§ 2.9): a type
 * the entries name is replaced by its entries (an entry with `id`, or with an
 * `external_id` the product holds, edits that feature; any other creates one),
 * and a deletion removes the feature it names.
 */
function applyFeatures(current: Json[], entries: Json[], nextId: () => string): Json[] {
  const touched = new Set(entries.filter((e) => !e.deleted).map((e) => e.type));
  let features = current.filter((f) => !touched.has(f.type));
  for (const entry of entries) {
    if (entry.deleted) {
      const before = features.length;
      features = features.filter(
        (f) => !(f.id === entry.id || (entry.external_id && f.external_id === entry.external_id)),
      );
      if (features.length === before) throw apiError(400, "feature_not_found");
      continue;
    }
    const existing = current.find(
      (f) =>
        (entry.id !== undefined && f.id === entry.id) ||
        (entry.id === undefined && entry.external_id && f.external_id === entry.external_id),
    );
    if (entry.id !== undefined && !existing) throw apiError(400, "feature_not_found");
    const settings = FEATURE_SETTINGS[entry.type];
    features.push({
      id: existing?.id ?? nextId(),
      type: entry.type,
      description: entry.description,
      external_id:
        entry.external_id !== undefined ? entry.external_id : (existing?.external_id ?? null),
      ...(settings ? { [settings]: entry[settings] ?? existing?.[settings] } : {}),
    });
  }
  const keys = features.map((f) => f.external_id).filter((key) => key !== null);
  if (new Set(keys).size !== keys.length)
    throw apiError(409, "feature_external_id_taken", "Two features of the product share a key.");
  return features;
}

const PRODUCT_PATCH_FIELDS = [
  "name",
  "description",
  "external_id",
  "metadata",
  "features",
  "status",
];
const METER_PATCH_FIELDS = ["name", "event_name", "aggregation", "unit_label", "external_id"];
/** The planner's `PRODUCT_GROUP_FIELDS` and `DISCOUNT_FIELDS` (promote-planner.ts). */
const PRODUCT_GROUP_FIELDS = [
  "name",
  "description",
  "upgrades_enabled",
  "upgrade_behavior",
  "upsells_enabled",
  "is_active",
];
const PRODUCT_GROUP_PATCH_FIELDS = [...PRODUCT_GROUP_FIELDS, "external_id"];
const DISCOUNT_FIELDS = [
  "name",
  "type",
  "amount",
  "percentage",
  "currency",
  "max_redemptions",
  "duration",
  "duration_in_months",
];
/** The values `upgrade_behavior` takes (the backend's `SubscriptionUpdateBehavior`); anything else answers `400`. */
const UPGRADE_BEHAVIORS = ["proration-charge-immediately", "proration-charge", "proration-none"];
const assertUpgradeBehavior = (body: Json) => {
  if (
    body.upgrade_behavior !== undefined &&
    body.upgrade_behavior !== null &&
    !UPGRADE_BEHAVIORS.includes(body.upgrade_behavior)
  )
    throw apiError(
      400,
      "validation_error",
      `upgrade_behavior must be one of ${UPGRADE_BEHAVIORS.join(", ")}.`,
    );
};
/** What a discount's write compares: its fields, key, expiry and products. */
const DISCOUNT_WRITE_FIELDS = [
  ...DISCOUNT_FIELDS,
  "external_id",
  "expiry_date",
  "applies_to_products",
];

/** A meter's write fields as promote sends them (`METER_FIELDS`). */
const METER_FIELDS = [
  "name",
  "event_name",
  "aggregation",
  "aggregation_property",
  "filter",
  "unit_label",
];
/** A product's write fields promote copies when test sets them (`PRODUCT_FIELDS`). */
const PRODUCT_FIELDS = [
  "name",
  "description",
  "price",
  "currency",
  "billing_type",
  "billing_period",
  "tax_mode",
  "tax_category",
  "business_net_pricing",
  "pay_what_you_want",
  "suggested_price",
  "trial_period_days",
  "trial_price",
  "default_success_url",
  "image_urls",
  "custom_fields",
  "abandoned_cart_recovery_enabled",
];
/** A usage price's request fields besides its meter (`USAGE_PRICE_FIELDS`). */
const USAGE_PRICE_FIELDS = [
  "unit_price",
  "free_allowance",
  "cap",
  "settlement_mode",
  "target_account",
  "target_account_name",
  "trial_usage_mode",
];
/** Feature types that live only in the dashboard: no `feature_type_not_promoted` warning. */
const DASHBOARD_ONLY_FEATURE_TYPES = ["githubRepository"];
const PRODUCT_WRITE_FIELDS = [
  ...PRODUCT_FIELDS,
  "recurring_interval",
  "recurring_interval_count",
  "external_id",
  "metadata",
  "status",
  "usage_prices",
  "features",
];
const METER_WRITE_FIELDS = [...METER_FIELDS, "external_id", "status"];

const normalizeName = (name: unknown) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/\s+/g, "");
const isAlike = (a: Json, b: Json) =>
  a.type === b.type && normalizeName(a.description) === normalizeName(b.description);

type Kind = "meter" | "product" | "product_group" | "discount";
const listOf = (catalog: Catalog, kind: Kind): Json[] =>
  ({
    meter: catalog.meters,
    product: catalog.products,
    product_group: catalog.productGroups,
    discount: catalog.discounts,
  })[kind];
interface Plan {
  kind: Kind;
  testId: string;
  liveId: string | null;
  plan: "write" | "needs_key" | "conflict" | "blocked" | "not_written";
  body?: Json;
  warnings?: Json[];
  candidates?: Json[];
  proposedExternalId?: string;
  featureCandidates?: Json[];
  error?: Json;
  blockedBy?: Json;
  /** The test meters and products a write names: a usage price's meter, a group's members, a discount's products. */
  references?: { kind: "meter" | "product"; testId: string }[];
}

/** `promoteCandidates`: unpaired live items with the same name, ranked. */
function candidatesFor(kind: Kind, test: Json, live: Json[], heldKeys: Set<string>): Json[] {
  const differenceFields = {
    meter: ["event_name", "aggregation", "unit_label", "status"],
    product: ["price", "currency", "billing_type", "billing_period", "status"],
    product_group: ["is_active", "upgrades_enabled", "upsells_enabled"],
    discount: [],
  }[kind];
  const rank = (item: Json) => [
    kind === "product" && item.billing_type === test.billing_type ? 0 : 1,
    item.status === "active" ? 0 : 1,
    kind === "product" ? Math.abs((item.price ?? 0) - (test.price ?? 0)) : 0,
  ];
  return live
    .filter(
      (item) =>
        normalizeName(item.name) === normalizeName(test.name) &&
        (item.external_id === null || !heldKeys.has(item.external_id)),
    )
    .sort((a, b) => {
      const [ra, rb] = [rank(a), rank(b)];
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
      return a.id < b.id ? -1 : 1;
    })
    .map((item) => ({
      live_id: item.id,
      external_id: item.external_id,
      name: item.name,
      status: item.status ?? "",
      ...(kind === "product"
        ? {
            price: item.price,
            currency: item.currency,
            billing_type: item.billing_type,
            billing_period: item.billing_period,
          }
        : {}),
      differences: differenceFields.filter((field) => !same(item[field], test[field])),
    }));
}

/** `pairPromoteFeatures`: the product body's `features`, or the features that need keys. */
function pairFeatures(test: Json[], live: Json[] | null) {
  const promoted = (f: Json) => FEATURE_SETTINGS[f.type] !== undefined;
  const skippedTypes = [
    ...new Set(
      test
        .map((f) => String(f.type ?? ""))
        .filter((type) => type !== "" && FEATURE_SETTINGS[type] === undefined),
    ),
  ].filter((type) => !DASHBOARD_ONLY_FEATURE_TYPES.includes(type));
  const testFeatures = test.filter(promoted);
  const liveFeatures = (live ?? []).filter(promoted);
  const pairs = new Map<Json, { live: Json; by: "key" | "description" }>();
  const pairedLive = new Set<Json>();
  for (const feature of testFeatures) {
    const match =
      feature.external_id === null
        ? undefined
        : liveFeatures.find((l) => l.external_id === feature.external_id);
    if (match) {
      pairs.set(feature, { live: match, by: "key" });
      pairedLive.add(match);
    }
  }
  const unmatchedTest = testFeatures.filter((f) => !pairs.has(f));
  const unmatchedLive = liveFeatures.filter((f) => !pairedLive.has(f));
  for (const feature of unmatchedTest) {
    if (feature.external_id !== null) continue;
    const alikeTest = unmatchedTest.filter((o) => isAlike(o, feature));
    const alikeLive = unmatchedLive.filter((o) => isAlike(o, feature));
    if (alikeTest.length === 1 && alikeLive.length === 1 && alikeLive[0].external_id === null) {
      pairs.set(feature, { live: alikeLive[0], by: "description" });
      pairedLive.add(alikeLive[0]);
    }
  }
  const testLeftovers = testFeatures.filter((f) => !pairs.has(f));
  const liveLeftovers = liveFeatures.filter((f) => !pairedLive.has(f));
  const entry = (f: Json) => ({
    ...(f.external_id === null ? {} : { external_id: f.external_id }),
    type: f.type,
    description: f.description,
    [FEATURE_SETTINGS[f.type]]: f[FEATURE_SETTINGS[f.type]],
  });
  const featureCandidates: Json[] = [];
  const entries: Json[] = [];
  for (const feature of testFeatures) {
    const pair = pairs.get(feature);
    if (pair) {
      entries.push(pair.by === "key" ? entry(feature) : { id: pair.live.id, ...entry(feature) });
      continue;
    }
    const liveOfType = liveLeftovers.filter((o) => o.type === feature.type);
    const alikeKeyless =
      feature.external_id === null &&
      testLeftovers.some((o) => o !== feature && o.external_id === null && isAlike(o, feature));
    if (liveOfType.length || alikeKeyless) {
      featureCandidates.push({
        test_feature_id: feature.id,
        type: feature.type,
        description: feature.description,
        external_id: feature.external_id,
        proposed_external_id: feature.external_id ?? feature.id,
        candidates: liveOfType.map((c) => ({
          live_feature_id: c.id,
          external_id: c.external_id,
          description: c.description,
        })),
      });
      continue;
    }
    entries.push(entry(feature));
  }
  for (const feature of liveLeftovers)
    if (!testLeftovers.some((o) => o.type === feature.type))
      entries.push({ id: feature.id, deleted: true });
  return {
    entries: testFeatures.length === 0 && liveFeatures.length === 0 ? null : entries,
    featureCandidates,
    skippedTypes,
  };
}

export interface PromoteSelect {
  meters?: "all" | string[];
  products?: "all" | string[];
  product_groups?: "all" | string[];
  discounts?: "all" | string[];
}
/** `select`'s keys and the kind each selects. */
const SELECT_KINDS = {
  meters: "meter",
  products: "product",
  product_groups: "product_group",
  discounts: "discount",
} as const;

/** How a {@link fakeCatalog} failure answers. */
export interface FailOptions {
  /** The call takes effect first (a write commits), then answers the error. */
  afterWrite?: boolean;
  headers?: Record<string, string>;
}

export interface FakeCatalogOptions {
  /** Items per promote page (the backend pages by time). */
  pageSize?: number;
  /** Rolled-back batches the real run's check takes; each but the last answers a page without items. */
  checkBatches?: number;
  /** A server that ignores `dry_run` on promote: it writes and answers `dry_run: false`. */
  ignoreDryRun?: boolean;
}

export function fakeCatalog(
  initial: { test?: Partial<Catalog>; live?: Partial<Catalog> } = {},
  init: FakeCatalogOptions = {},
) {
  const options: FakeCatalogOptions = { pageSize: 50, checkBatches: 1, ...init };
  const stores: Record<Side, Catalog> = {
    test: {
      meters: [],
      products: [],
      productGroups: [],
      discounts: [],
      ...structuredClone(initial.test ?? {}),
    },
    live: {
      meters: [],
      products: [],
      productGroups: [],
      discounts: [],
      ...structuredClone(initial.live ?? {}),
    },
  };
  const calls: CatalogCall[] = [];
  let counter = 100;
  const nextId = (prefix: string) => `${prefix}_${++counter}`;
  const failures: {
    match: (call: CatalogCall) => boolean;
    status: number;
    body: Json;
    options: FailOptions;
  }[] = [];
  /** The check and the write of the item with this test id answer this error; `createOnly`: only a create. */
  const refusals = new Map<string, { error: ApiError; createOnly: boolean }>();
  /** Rewrites each reported promote item (snake_case), for answers the planner doesn't give. */
  let editItem: (item: Json) => Json = (item) => item;
  /** Test ids whose command changes between the check and the write. */
  const changedAfterCheck = new Set<string>();
  /** Files the export flagged, per test product (`file_missing`, `file_location_invalid`). */
  const flaggedFiles = new Map<string, { code: string; fileIds: string[] }>();
  interface Run {
    select: unknown;
    dryRun: boolean;
    force: boolean;
    items: Json[] | null;
    checkedBatches: number;
    validation: Json | null;
    offset: number;
    pages: number;
  }
  const runs = new Map<string, Run>();

  const find = (catalog: Catalog, kind: Kind, id: string) =>
    listOf(catalog, kind).find((item) => item.id === id);

  /** `PATCH /v1/{kind}s/{id}` on one side. */
  const patch = (side: Side, kind: Kind, id: string, body: Json, dryRun: boolean) => {
    const catalog = dryRun ? structuredClone(stores[side]) : stores[side];
    const items = listOf(catalog, kind);
    const existing = items.find((item) => item.id === id);
    if (!existing) throw apiError(404, "not_found");
    if (kind === "product_group") assertUpgradeBehavior(body);
    if (
      typeof body.external_id === "string" &&
      body.external_id !== existing.external_id &&
      items.some((item) => item !== existing && item.external_id === body.external_id)
    )
      throw apiError(409, "external_id_taken", `The external_id ${body.external_id} is taken.`, {
        external_id: body.external_id,
      });
    const after = structuredClone(existing);
    for (const [key, value] of Object.entries(body)) if (key !== "features") after[key] = value;
    if (body.features)
      after.features = applyFeatures(existing.features, body.features, () => nextId("feat"));
    const fields =
      kind === "meter"
        ? METER_PATCH_FIELDS
        : kind === "product_group"
          ? PRODUCT_GROUP_PATCH_FIELDS
          : PRODUCT_PATCH_FIELDS;
    const changes = changesOf(existing, after, fields);
    if (changes.length) Object.assign(existing, after);
    return {
      ...structuredClone(existing),
      write_result: {
        result: changes.length ? "updated" : "unchanged",
        dry_run: dryRun,
        changes,
        warnings: [],
      },
    };
  };

  /** The planner (`planPromote`) over the stores as they are now. */
  const plan = (select: PromoteSelect | undefined): Plan[] => {
    const selection: PromoteSelect = select ?? {
      meters: "all",
      products: "all",
      product_groups: "all",
      discounts: "all",
    };
    const selected = (kind: keyof PromoteSelect, id: string) => {
      const s = selection[kind];
      return s === "all" || (Array.isArray(s) && s.includes(id));
    };
    const byId = (a: Json, b: Json) => (a.id < b.id ? -1 : 1);
    const heldKeys = (items: Json[]) =>
      new Set(items.map((i) => i.external_id).filter((k): k is string => k !== null));
    const { test, live } = stores;
    const plans: Plan[] = [];
    const notLive = (kind: Kind, item: Json, s: unknown): Plan | null =>
      s === "all"
        ? null
        : {
            kind,
            testId: item.id,
            liveId: null,
            plan: "not_written",
            error: {
              status: 409,
              code: "archived_not_in_live",
              message: `The test ${kind} is archived in test, and live has no ${kind} with its external_id.`,
            },
          };
    const needsKey = (kind: Kind, item: Json, liveItems: Json[], testItems: Json[]): Plan => ({
      kind,
      testId: item.id,
      liveId: null,
      plan: "needs_key",
      candidates: candidatesFor(kind, item, liveItems, heldKeys(testItems)),
      proposedExternalId: item.id,
      featureCandidates: [],
    });
    const writtenMeters = new Set<string>();
    const writtenProducts = new Set<string>();
    for (const item of test.meters.filter((m) => selected("meters", m.id)).sort(byId)) {
      const liveMeter = item.external_id
        ? live.meters.find((m) => m.external_id === item.external_id)
        : undefined;
      if (item.status === "archived" && !liveMeter) {
        const p = notLive("meter", item, selection.meters);
        if (p) plans.push(p);
        continue;
      }
      if (item.external_id === null) {
        plans.push(needsKey("meter", item, live.meters, test.meters));
        continue;
      }
      const body: Json = { external_id: item.external_id };
      for (const field of METER_FIELDS) if (item[field] !== undefined) body[field] = item[field];
      if (liveMeter) body.status = item.status;
      const candidates = liveMeter
        ? []
        : candidatesFor("meter", item, live.meters, heldKeys(test.meters));
      writtenMeters.add(item.id);
      plans.push({
        kind: "meter",
        testId: item.id,
        liveId: liveMeter?.id ?? null,
        plan: "write",
        body,
        candidates,
        warnings: candidates.length ? [{ code: "possible_rename", path: "external_id" }] : [],
      });
    }
    for (const item of test.products.filter((p) => selected("products", p.id)).sort(byId)) {
      const liveProduct = item.external_id
        ? live.products.find((p) => p.external_id === item.external_id)
        : undefined;
      const liveId = liveProduct?.id ?? null;
      if (item.status === "archived" && !liveProduct) {
        const p = notLive("product", item, selection.products);
        if (p) plans.push(p);
        continue;
      }
      if (item.external_id === null) {
        plans.push(needsKey("product", item, live.products, test.products));
        continue;
      }
      // Each usage price names its meter by the meter's key; a meter without
      // one, or one that doesn't reach live in this run, blocks the product.
      const usagePrices: Json[] = [];
      let blockedBy: string | null = null;
      for (const usagePrice of (item.usage_prices ?? []) as Json[]) {
        const meterId = String(usagePrice.meter_id ?? "");
        const meterKey = test.meters.find((m) => m.id === meterId)?.external_id ?? null;
        const reachesLive =
          meterKey !== null &&
          (live.meters.some((m) => m.external_id === meterKey) || writtenMeters.has(meterId));
        if (!reachesLive) {
          blockedBy = meterId;
          break;
        }
        const entry: Json = { meter_external_id: meterKey };
        for (const field of USAGE_PRICE_FIELDS)
          if (usagePrice[field] !== undefined) entry[field] = usagePrice[field];
        usagePrices.push(entry);
      }
      if (blockedBy !== null) {
        plans.push({
          kind: "product",
          testId: item.id,
          liveId,
          plan: "blocked",
          blockedBy: { kind: "meter", test_id: blockedBy },
        });
        continue;
      }
      const features = pairFeatures(
        item.features ?? [],
        liveProduct ? (liveProduct.features ?? []) : null,
      );
      if (features.featureCandidates.length) {
        plans.push({
          kind: "product",
          testId: item.id,
          liveId,
          plan: "needs_key",
          candidates: [],
          featureCandidates: features.featureCandidates,
        });
        continue;
      }
      const liveOnly = liveProduct
        ? Object.keys(liveProduct.metadata ?? {}).filter(
            (key) => item.metadata === null || !Object.hasOwn(item.metadata, key),
          )
        : [];
      if (liveOnly.length) {
        plans.push({
          kind: "product",
          testId: item.id,
          liveId,
          plan: "conflict",
          error: {
            status: 409,
            code: "live_metadata_not_in_test",
            message: `The live product's metadata has keys the test product doesn't: ${liveOnly.join(", ")}. Promote never clears them.`,
            details: { keys: liveOnly },
          },
        });
        continue;
      }
      const body: Json = { external_id: item.external_id };
      for (const field of PRODUCT_FIELDS)
        if (item[field] !== undefined && item[field] !== null) body[field] = item[field];
      if (body.billing_period === "custom") {
        body.recurring_interval = item.recurring_interval;
        body.recurring_interval_count = item.recurring_interval_count;
      }
      if (item.metadata !== null) body.metadata = item.metadata;
      body.status = item.status;
      if (usagePrices.length || (liveProduct?.usage_prices ?? []).length)
        body.usage_prices = usagePrices;
      if (features.entries !== null) body.features = features.entries;
      const candidates = liveProduct
        ? []
        : candidatesFor("product", item, live.products, heldKeys(test.products));
      const flag = flaggedFiles.get(item.id);
      writtenProducts.add(item.id);
      plans.push({
        kind: "product",
        testId: item.id,
        liveId,
        plan: "write",
        body,
        references: ((item.usage_prices ?? []) as Json[]).map((usagePrice) => ({
          kind: "meter" as const,
          testId: String(usagePrice.meter_id),
        })),
        candidates,
        warnings: [
          ...(candidates.length ? [{ code: "possible_rename", path: "external_id" }] : []),
          ...features.skippedTypes.map((type) => ({
            code: "feature_type_not_promoted",
            path: `features[type=${type}]`,
          })),
          ...(flag?.fileIds ?? []).map((fileId) => ({
            code: flag!.code,
            path: "files",
            key: fileId,
          })),
        ],
      });
    }
    // Product groups: paired by key; members are named by their products' keys,
    // and a member that won't reach live blocks the group.
    for (const item of test.productGroups
      .filter((g) => selected("product_groups", g.id))
      .sort(byId)) {
      if (item.external_id === null) {
        plans.push(needsKey("product_group", item, live.productGroups, test.productGroups));
        continue;
      }
      const liveGroup = live.productGroups.find((g) => g.external_id === item.external_id);
      const memberKeys: string[] = [];
      let blockedBy: string | null = null;
      for (const member of (item.products ?? []) as Json[]) {
        const productKey = test.products.find((p) => p.id === member.id)?.external_id ?? null;
        const reachesLive =
          productKey !== null &&
          (live.products.some((p) => p.external_id === productKey) ||
            writtenProducts.has(member.id));
        if (!reachesLive) {
          blockedBy = member.id;
          break;
        }
        memberKeys.push(productKey);
      }
      if (blockedBy !== null) {
        plans.push({
          kind: "product_group",
          testId: item.id,
          liveId: liveGroup?.id ?? null,
          plan: "blocked",
          blockedBy: { kind: "product", test_id: blockedBy },
        });
        continue;
      }
      const body: Json = { external_id: item.external_id };
      for (const field of PRODUCT_GROUP_FIELDS)
        if (item[field] !== undefined && item[field] !== null) body[field] = item[field];
      body.products = memberKeys.map((key) => ({ external_id: key }));
      const candidates = liveGroup
        ? []
        : candidatesFor("product_group", item, live.productGroups, heldKeys(test.productGroups));
      plans.push({
        kind: "product_group",
        testId: item.id,
        liveId: liveGroup?.id ?? null,
        plan: "write",
        body,
        references: ((item.products ?? []) as Json[]).map((member) => ({
          kind: "product" as const,
          testId: String(member.id),
        })),
        candidates,
        warnings: candidates.length ? [{ code: "possible_rename", path: "external_id" }] : [],
      });
    }
    // Discounts: matched by code, ignoring case; a key only live has is never cleared.
    for (const item of test.discounts.filter((d) => selected("discounts", d.id)).sort(byId)) {
      const liveDiscount = live.discounts.find(
        (d) => String(d.code).toLowerCase() === String(item.code).toLowerCase(),
      );
      const expired =
        item.expiry_date !== null && new Date(item.expiry_date).getTime() <= Date.now();
      if (expired && !liveDiscount) {
        if (selection.discounts !== "all")
          plans.push({
            kind: "discount",
            testId: item.id,
            liveId: null,
            plan: "not_written",
            error: {
              status: 409,
              code: "expired_not_in_live",
              message:
                "The test discount has expired, and live has no discount with its code. Promote never creates an expired discount; give it a future expiry in test to promote it.",
            },
          });
        continue;
      }
      if (item.external_id === null && liveDiscount && liveDiscount.external_id !== null) {
        plans.push({
          kind: "discount",
          testId: item.id,
          liveId: liveDiscount.id,
          plan: "conflict",
          error: {
            status: 409,
            code: "live_external_id_not_in_test",
            message: `The live discount with this code has the external_id "${liveDiscount.external_id}", and the test discount has none. Promote never clears a live key.`,
            details: { external_id: liveDiscount.external_id },
          },
        });
        continue;
      }
      const productKeyOf = (productId: string) =>
        test.products.find((p) => p.id === productId)?.external_id ?? null;
      const blockedBy = ((item.applies_to_products ?? []) as string[]).find((productId) => {
        const productKey = productKeyOf(productId);
        return !(
          productKey !== null &&
          (live.products.some((p) => p.external_id === productKey) ||
            writtenProducts.has(productId))
        );
      });
      if (blockedBy !== undefined) {
        plans.push({
          kind: "discount",
          testId: item.id,
          liveId: liveDiscount?.id ?? null,
          plan: "blocked",
          blockedBy: { kind: "product", test_id: blockedBy },
        });
        continue;
      }
      const body: Json = { code: item.code };
      if (item.external_id !== null) body.external_id = item.external_id;
      for (const field of DISCOUNT_FIELDS)
        if (item[field] !== undefined && item[field] !== null) body[field] = item[field];
      if (item.expiry_date !== null && !expired) body.expiry_date = item.expiry_date;
      // Products are sent by key; the write turns them into the live ids.
      body.applies_to_product_external_ids = ((item.applies_to_products ?? []) as string[]).map(
        productKeyOf,
      );
      plans.push({
        kind: "discount",
        testId: item.id,
        liveId: liveDiscount?.id ?? null,
        plan: "write",
        body,
        references: ((item.applies_to_products ?? []) as string[]).map((productId) => ({
          kind: "product" as const,
          testId: productId,
        })),
        candidates: [],
        warnings: expired
          ? [
              {
                code: "expiry_not_promoted",
                path: "expiry_date",
                details: { live_expiry_date: liveDiscount?.expiry_date ?? null },
              },
            ]
          : [],
      });
    }
    return plans;
  };

  /** Runs a planned write on a live catalog: the keyed upsert of its kind. */
  const upsert = (catalog: Catalog, p: Plan, dryRun: boolean): Json => {
    const body = { ...p.body! };
    const refusal = refusals.get(p.testId);
    if (refusal) {
      const paired =
        p.kind === "discount"
          ? listOf(catalog, p.kind).some(
              (item) => String(item.code).toLowerCase() === String(body.code).toLowerCase(),
            )
          : listOf(catalog, p.kind).some((item) => item.external_id === body.external_id);
      if (!refusal.createOnly || !paired) throw refusal.error;
    }
    // The product upsert resolves each usage price's meter key to the live meter.
    if (Array.isArray(body.usage_prices))
      body.usage_prices = body.usage_prices.map(({ meter_external_id, ...fields }: Json) => {
        const meter = catalog.meters.find((m) => m.external_id === meter_external_id);
        if (!meter)
          throw apiError(400, "reference_not_found", `No meter has the key ${meter_external_id}.`);
        return { meter_id: meter.id, ...fields };
      });
    if (p.kind === "product_group") assertUpgradeBehavior(body);
    // A group's members are sent by their products' keys and stored by id.
    if (p.kind === "product_group")
      body.products = (body.products as Json[]).map(({ external_id }) => {
        const product = catalog.products.find((x) => x.external_id === external_id);
        if (!product)
          throw apiError(400, "reference_not_found", `No product has the key ${external_id}.`);
        return { id: product.id, external_id };
      });
    const items = listOf(catalog, p.kind);
    const existing =
      p.kind === "discount"
        ? items.find((item) => String(item.code).toLowerCase() === String(body.code).toLowerCase())
        : items.find((item) => item.external_id === body.external_id);
    if (p.kind === "discount") {
      body.applies_to_products = (body.applies_to_product_external_ids as string[]).map((key) => {
        const product = catalog.products.find((x) => x.external_id === key);
        if (!product) throw apiError(400, "reference_not_found", `No product has the key ${key}.`);
        return product.id;
      });
      delete body.applies_to_product_external_ids;
    }
    // A product belongs to one group at a time: claiming one another live group holds is refused.
    if (p.kind === "product_group") {
      const held = (body.products as Json[]).find((member) =>
        catalog.productGroups.some(
          (group) =>
            group !== existing &&
            (group.products as Json[]).some((other) => other.id === member.id),
        ),
      );
      if (held)
        throw apiError(
          409,
          "product_already_grouped",
          `The product ${held.id} is already in another product group.`,
        );
    }
    if (!existing) {
      const created =
        p.kind === "meter"
          ? meterJson(nextId("mtr"), { ...body, status: "active" })
          : p.kind === "product_group"
            ? productGroupJson(nextId("pg"), { ...body, mode: "live" })
            : p.kind === "discount"
              ? discountJson(nextId("disc"), body)
              : sideProduct("live", nextId("prod"), { ...body, features: [] });
      if (p.kind === "product" && body.features)
        created.features = applyFeatures([], body.features, () => nextId("feat"));
      items.push(created);
      return { liveId: created.id, result: "created", changes: [] };
    }
    const after = structuredClone(existing);
    for (const [key, value] of Object.entries(body)) if (key !== "features") after[key] = value;
    if (body.features)
      after.features = applyFeatures(existing.features ?? [], body.features, () => nextId("feat"));
    const changes = changesOf(
      existing,
      after,
      {
        meter: METER_WRITE_FIELDS,
        product: PRODUCT_WRITE_FIELDS,
        product_group: [...PRODUCT_GROUP_PATCH_FIELDS, "products"],
        discount: DISCOUNT_WRITE_FIELDS,
      }[p.kind],
    );
    if (changes.length) Object.assign(existing, after);
    void dryRun;
    return { liveId: existing.id, result: changes.length ? "updated" : "unchanged", changes };
  };

  /** One reported item; `written` is the upsert's answer, or the error that refused it. */
  const report = (
    p: Plan,
    outcome: { written?: Json; error?: ApiError; dryRun: boolean },
  ): Json => {
    const base: Json = { kind: p.kind, test_id: p.testId, live_id: p.liveId };
    if (p.plan === "needs_key")
      return {
        ...base,
        result: "needs_key",
        candidates: p.candidates,
        ...(p.proposedExternalId !== undefined
          ? { proposed_external_id: p.proposedExternalId }
          : {}),
        feature_candidates: p.featureCandidates,
      };
    if (p.plan === "blocked") return { ...base, result: "blocked", blocked_by: p.blockedBy };
    if (p.plan === "conflict") return { ...base, result: "conflict", error: p.error };
    if (p.plan === "not_written") return { ...base, result: "not_written", error: p.error };
    if (outcome.error) {
      const { status, body } = outcome.error;
      return {
        ...base,
        result: status === 409 ? "conflict" : "failed",
        error: { status, code: body.code ?? null, message: body.message ?? String(body.code) },
        ...(p.candidates?.length ? { candidates: p.candidates } : {}),
      };
    }
    const written = outcome.written!;
    return {
      ...base,
      live_id: written.liveId,
      result: written.result,
      write_result: {
        result: written.result,
        dry_run: outcome.dryRun,
        changes: written.changes,
        warnings: p.warnings ?? [],
      },
      ...(p.candidates?.length ? { candidates: p.candidates } : {}),
    };
  };

  /**
   * The items of the plans in order, each answered by `answer` unless it
   * names a new meter or product (no live id) that an earlier item left
   * unwritten: then it is `blocked` by that item, as the backend's
   * `blockingReference` and `recordMeter` report it, in a dry run, a forced
   * run and a check that failed alike. An item `ownFirst` names keeps its own
   * answer even then: a failed check reports an item's own refusal before what
   * it names (the backend's `reportCheckFailed`).
   */
  const inOrder = (
    plans: Plan[],
    answer: (p: Plan, index: number) => Json,
    ownFirst: (p: Plan) => boolean = () => false,
  ): Json[] => {
    const notWritten = new Set<string>();
    return plans.map((p, index) => {
      const blocker =
        p.plan === "write" && !ownFirst(p)
          ? p.references?.find((r) => notWritten.has(`${r.kind}:${r.testId}`))
          : undefined;
      const item: Json = blocker
        ? {
            kind: p.kind,
            test_id: p.testId,
            live_id: p.liveId,
            result: "blocked",
            blocked_by: { kind: blocker.kind, test_id: blocker.testId },
          }
        : answer(p, index);
      if (
        (item.kind === "meter" || item.kind === "product") &&
        !["created", "updated", "unchanged"].includes(item.result) &&
        item.live_id === null
      )
        notWritten.add(`${item.kind}:${item.test_id}`);
      return item;
    });
  };

  /** Runs every write of the plans on `catalog`; the refused ones carry their error. */
  const runWrites = (catalog: Catalog, plans: Plan[], dryRun: boolean) =>
    inOrder(plans, (p) => {
      if (p.plan !== "write") return report(p, { dryRun });
      try {
        return report(p, { written: upsert(catalog, p, dryRun), dryRun });
      } catch (error) {
        if (error instanceof ApiError) return report(p, { error, dryRun });
        throw error;
      }
    });

  const promote = (b: Json, dryRun: boolean): Json => {
    for (const kind of Object.keys(SELECT_KINDS) as (keyof typeof SELECT_KINDS)[]) {
      const ids = b.select?.[kind];
      if (b.select && b.select[kind] === null) throw apiError(400, "validation_error");
      if (Array.isArray(ids))
        for (const id of ids)
          if (!find(stores.test, SELECT_KINDS[kind], id))
            throw apiError(400, "reference_not_found", `Unknown test ${kind} ${id}`, {
              field: `select.${kind}`,
              key: id,
            });
    }
    let runId: string;
    let run: Run;
    if (b.cursor === undefined || b.cursor === null) {
      runId = nextId("cprun");
      run = {
        select: b.select ?? null,
        dryRun,
        force: b.force === true,
        items: null,
        checkedBatches: 0,
        validation: null,
        offset: 0,
        pages: 0,
      };
      runs.set(runId, run);
    } else {
      const match = /^cur_(cprun_\d+)_\d+$/.exec(String(b.cursor));
      const found = match ? runs.get(match[1]) : undefined;
      if (!found || !same(found.select, b.select ?? null) || found.dryRun !== dryRun)
        throw apiError(
          400,
          "invalid_cursor",
          "The cursor wasn't issued for this select and dry_run.",
        );
      runId = match![1];
      run = found;
    }
    run.pages++;
    const realDryRun = dryRun && !options.ignoreDryRun;
    if (run.items === null) {
      const plans = plan(b.select);
      if (realDryRun) run.items = runWrites(structuredClone(stores.live), plans, true);
      else if (dryRun) run.items = runWrites(stores.live, plans, false);
      else {
        // The check: every write together, rolled back, within the page budget.
        run.checkedBatches++;
        const batches = options.checkBatches!;
        if (run.checkedBatches < batches) {
          run.validation = {
            scope: batches > 1 ? "per_layer" : "selection",
            batches,
            checked_batches: run.checkedBatches,
            passed: null,
            written: null,
          };
          return page(runId, run, []);
        }
        const checked = runWrites(structuredClone(stores.live), plans, true);
        const refused = checked.filter((i) => i.result === "conflict" || i.result === "failed");
        const refusedIds = new Set(
          refused
            .filter((i) => plans.find((p) => p.testId === i.test_id)?.plan === "write")
            .map((i) => i.test_id),
        );
        const passed = refusedIds.size === 0;
        const written = passed || run.force;
        run.validation = {
          scope: batches > 1 ? "per_layer" : "selection",
          batches,
          checked_batches: batches,
          passed,
          written,
        };
        run.items = inOrder(
          plans,
          (p, index) => {
            if (p.plan !== "write" || refusedIds.has(p.testId)) return checked[index];
            if (!written)
              return {
                kind: p.kind,
                test_id: p.testId,
                live_id: p.liveId,
                result: "not_written",
                error: {
                  status: 409,
                  code: "promote_check_failed",
                  message: "The check failed for another item, and force wasn't sent.",
                },
              };
            if (changedAfterCheck.has(p.testId))
              return {
                kind: p.kind,
                test_id: p.testId,
                live_id: p.liveId,
                result: "not_written",
                error: {
                  status: 409,
                  code: "changed_since_check",
                  message: "Its write isn't the one the run checked; promote again.",
                },
              };
            return runWrites(stores.live, [p], false)[0];
          },
          (p) => refusedIds.has(p.testId),
        );
      }
    }
    const items = run.items.slice(run.offset, run.offset + options.pageSize!).map(editItem);
    run.offset += items.length;
    return page(runId, run, items);
  };

  const page = (runId: string, run: Run, items: Json[]): Json => {
    const done = run.items !== null && run.offset >= run.items.length;
    const summary: Json = {
      created: 0,
      updated: 0,
      unchanged: 0,
      needs_key: 0,
      conflict: 0,
      failed: 0,
      blocked: 0,
      not_written: 0,
    };
    for (const item of items) summary[item.result]++;
    // The check's progress is on the pages that ran it and the first page with items.
    const validation =
      run.dryRun || (run.items !== null && run.offset > items.length) ? null : run.validation;
    return {
      run_id: runId,
      dry_run: run.dryRun && !options.ignoreDryRun,
      summary,
      items,
      validation,
      next_cursor: done ? null : `cur_${runId}_${run.pages}`,
    };
  };

  const respond = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const side: Side = url.hostname === "api.creem.io" ? "live" : "test";
    if (url.hostname !== "api.creem.io" && url.hostname !== "test-api.creem.io")
      throw new Error(`UNEXPECTED_FETCH ${request.method} ${url}`);
    const path = url.pathname;
    const text = request.method === "GET" ? "" : await request.text();
    const body = text ? (JSON.parse(text) as Json) : undefined;
    const dryRun = url.searchParams.get("dry_run") === "true";
    const call: CatalogCall = {
      side,
      method: request.method,
      path,
      query: url.search,
      ...(body ? { body } : {}),
      ...(dryRun ? { dryRun } : {}),
    };
    calls.push(call);
    const failure = failures.find((f) => f.match(call));
    const failed = () =>
      Response.json(failure!.body, { status: failure!.status, headers: failure!.options.headers });
    if (failure && !failure.options.afterWrite) return failed();
    const response = await handle(request, url, side, path, body, dryRun);
    // The request went through; only its answer is the error.
    return failure ? failed() : response;
  };

  const handle = async (
    request: Request,
    url: URL,
    side: Side,
    path: string,
    body: Json | undefined,
    dryRun: boolean,
  ): Promise<Response> => {
    try {
      const productMatch = /^\/v1\/products\/([^/]+)$/.exec(path);
      const meterMatch = /^\/v1\/meters\/([^/]+)$/.exec(path);
      const groupMatch = /^\/v1\/product-groups\/([^/]+)$/.exec(path);
      if (request.method === "GET" && path === "/v1/products/search") {
        const key = url.searchParams.get("external_id");
        const items = stores[side].products.filter((p) => key === null || p.external_id === key);
        return Response.json({
          items,
          pagination: {
            total_records: items.length,
            total_pages: 1,
            current_page: 1,
            next_page: null,
            prev_page: null,
          },
        });
      }
      if (request.method === "GET" && productMatch) {
        const product = find(stores[side], "product", productMatch[1]);
        if (!product) throw apiError(404, "not_found");
        return Response.json(product);
      }
      if (request.method === "GET" && meterMatch) {
        const meter = find(stores[side], "meter", meterMatch[1]);
        if (!meter) throw apiError(404, "not_found");
        return Response.json(meter);
      }
      if (request.method === "GET" && groupMatch) {
        const group = find(stores[side], "product_group", groupMatch[1]);
        if (!group) throw apiError(404, "not_found");
        return Response.json(group);
      }
      if (request.method === "PATCH" && groupMatch)
        return Response.json(patch(side, "product_group", groupMatch[1], body ?? {}, dryRun));
      if (request.method === "PATCH" && productMatch)
        return Response.json(patch(side, "product", productMatch[1], body ?? {}, dryRun));
      if (request.method === "PATCH" && meterMatch)
        return Response.json(patch(side, "meter", meterMatch[1], body ?? {}, dryRun));
      if (request.method === "POST" && path === "/v1/catalog/promote") {
        if (side === "test") throw apiError(400, "live_only", "Promote runs on the live API.");
        return Response.json(promote(body ?? {}, dryRun));
      }
      return Response.json({ code: "not_found", path }, { status: 404 });
    } catch (error) {
      if (error instanceof ApiError) return Response.json(error.body, { status: error.status });
      throw error;
    }
  };

  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    respond(input instanceof Request ? input : new Request(input, init)),
  );
  const client = (side: Side) =>
    new Creem({
      apiKey: side === "live" ? "creem_fixture_live" : "creem_test_fixture",
      server: side === "live" ? "prod" : "test",
      httpClient: new HTTPClient({ fetcher }),
      retryConfig: { strategy: "none" },
    });
  const isWrite = (c: CatalogCall) =>
    c.method !== "GET" && !c.dryRun && c.path !== "/v1/catalog/promote";
  return {
    stores,
    calls,
    test: client("test"),
    live: client("live"),
    options,
    /** PATCHes that write, on either side, in order. */
    writes: () => calls.filter(isWrite),
    /** `POST /v1/catalog/promote` calls. */
    promotes: () => calls.filter((c) => c.path === "/v1/catalog/promote"),
    /** Promote calls without `?dry_run=true`. */
    realRuns: () => calls.filter((c) => c.path === "/v1/catalog/promote" && !c.dryRun),
    /** Calls that match answer this error; with `afterWrite`, after the call took effect. */
    fail(
      match: (call: CatalogCall) => boolean,
      status: number,
      body: Json,
      options: FailOptions = {},
    ) {
      failures.push({ match, status, body, options });
    },
    /**
     * The check and the write of this test item answer this error (a guard);
     * with `createOnly`, only while no live item has its key (or code).
     */
    refuse(
      testId: string,
      status: number,
      code: string,
      message = code,
      options: { createOnly?: boolean } = {},
    ) {
      refusals.set(testId, {
        error: apiError(status, code, message),
        createOnly: options.createOnly === true,
      });
    },
    /** Rewrites every promote item as it is answered (snake_case), for shapes the planner doesn't give. */
    editItems(edit: (item: Json) => Json) {
      editItem = edit;
    },
    /** Files the export flagged on this test product: one warning each on its write. */
    flagFiles(testId: string, code: string, fileIds: string[]) {
      flaggedFiles.set(testId, { code, fileIds });
    },
    /** This item's write changes between the check and the write (`changed_since_check`). */
    changeAfterCheck(testId: string) {
      changedAfterCheck.add(testId);
    },
  };
}
