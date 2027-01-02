import type {
  CreateMeterApiRequestDto,
  DiscountEntity,
  FeatureEntity,
  MeterApiResponseDto,
  ProductEntity,
} from "creem/models/components";
import type {
  CreateDiscountRequest,
  CreateProductRequest,
  UpdateDiscountRequest,
  UpdateProductRequest,
} from "creem/models/operations";
import type { CreemCatalog } from "./catalog";
import { billingPeriodKey, guardPeriodChanges } from "./period-guard";
import {
  UPLOAD_PREFIX,
  clearsField,
  issue,
  sameName,
  type AdoptionMatcher,
  type MigrationPlan,
  type MigrationRequest,
} from "./plan";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  newItem,
  summarize,
  type MigrationError,
  type MigrationIssue,
  type MigrationItem,
  type MigrationReport,
} from "./report";

/**
 * The planning steps every migrator repeats once it has mapped a source object
 * onto a Creem body: finding the stored object, sending back what the merchant
 * added in Creem, choosing the write, and assembling the plan. Each provider's
 * `fromX` maps; these decide how the mapped bodies reach a store that may
 * already hold them.
 */

type ProductBody = CreateProductRequest["createProductRequestEntity"];
type ProductUpdate = UpdateProductRequest["updateProductRequestEntity"];
type DiscountBody = CreateDiscountRequest["createDiscountRequestEntity"];
type DiscountUpdate = UpdateDiscountRequest["updateDiscountRequestEntity"];
export type Feature = NonNullable<ProductBody["features"]>[number];

/**
 * What a run's planning steps share, made once by its migrator: the source's
 * name and Creem's, as its messages spell them, and the keys of the stored
 * products whose billing period this run changes.
 */
export interface PlanRun {
  readonly source: string;
  readonly creem: string;
  /** Filled by `plannedProductWrite`, read by `discountChanges`. */
  readonly periodChanges: Set<string>;
}

export const planRun = (source: string, { creem = "Creem" } = {}): PlanRun => ({
  source,
  creem,
  periodChanges: new Set(),
});

/** Creem objects by their key; unkeyed ones are left out. */
export const byKey = <T extends { externalId: string | null }>(list: T[]) =>
  new Map(list.filter((o) => o.externalId).map((o) => [o.externalId as string, o]));

/**
 * The stored products a planned one may adopt: those with its name, the same
 * billing type first, then active before archived, then the closest price.
 */
export function productLookalikes(
  products: ProductEntity[],
  body: { name?: string; billingType?: string; price?: number },
): ProductEntity[] {
  return products
    .filter((p) => sameName(p.name, body.name ?? ""))
    .sort(
      (a, b) =>
        Number(a.billingType !== body.billingType) - Number(b.billingType !== body.billingType) ||
        Number(a.status === "archived") - Number(b.status === "archived") ||
        Math.abs(a.price - body.price!) - Math.abs(b.price - body.price!),
    );
}

/** The stored discounts with this code (codes match ignoring case); none without a code. */
export const discountsWithCode = (discounts: DiscountEntity[], code: string | undefined) =>
  code === undefined ? [] : discounts.filter((d) => d.code.toUpperCase() === code.toUpperCase());

/**
 * The key of each stored product after this run, by Creem id: its own, or the
 * one an adoption in this run gives it.
 */
export function productKeys(products: ProductEntity[], items: MigrationItem[]) {
  return new Map([
    ...products.filter((p) => p.externalId).map((p) => [p.id, p.externalId as string] as const),
    ...items
      .filter((i) => i.adopted_from && i.action !== "skip")
      .map((i) => [i.adopted_from as string, i.key] as const),
  ]);
}

// ---- writes

/**
 * The write of a stored product or discount: adopting it gives it its key and
 * makes the changes in one PATCH by id; an update that clears a field (`null`)
 * is a PATCH by id too, since the keyed upsert takes no `null`; anything else
 * is the keyed upsert.
 */
export function productWrite(
  key: string,
  id: string,
  update: ProductUpdate,
  item: MigrationItem,
  dependsOn?: string[],
): MigrationRequest {
  const waits = dependsOn ? { dependsOn } : {};
  if (item.adopted_from)
    return {
      type: "adopt_product",
      key,
      request: { id, updateProductRequestEntity: { externalId: key, ...update } },
      ...waits,
    };
  if (clearsField(update))
    return {
      type: "update_product",
      key,
      request: { id, updateProductRequestEntity: update },
      ...waits,
    };
  return {
    type: "upsert_product",
    key,
    request: { createProductRequestEntity: { ...(update as ProductBody), externalId: key } },
    ...waits,
  };
}

/** `productWrite` for a discount. `dependsOn` is kept as given, also when empty. */
export function discountWrite(
  key: string,
  id: string,
  update: DiscountUpdate,
  item: MigrationItem,
  dependsOn?: string[],
): MigrationRequest {
  const waits = dependsOn ? { dependsOn } : {};
  if (item.adopted_from)
    return {
      type: "adopt_discount",
      key,
      request: { id, updateDiscountRequestEntity: { externalId: key, ...update } },
      ...waits,
    };
  if (clearsField(update))
    return {
      type: "update_discount",
      key,
      request: { id, updateDiscountRequestEntity: update },
      ...waits,
    };
  return {
    type: "upsert_discount",
    key,
    request: { createDiscountRequestEntity: { ...(update as DiscountBody), externalId: key } },
    ...waits,
  };
}

/**
 * The write of a stored object compared field by field (`changes` names the
 * fields `update` sets), or `undefined` when nothing changes and the item is
 * `unchanged`. An adoption is always written: it gives the key.
 */
export function changedWrite<U>(
  write: (
    key: string,
    id: string,
    update: U,
    item: MigrationItem,
    dependsOn?: string[],
  ) => MigrationRequest,
  key: string,
  id: string,
  update: U,
  changes: string[],
  item: MigrationItem,
  dependsOn?: string[],
): MigrationRequest | undefined {
  item.changes.push(...changes);
  if (!item.adopted_from && !changes.length) {
    item.action = "unchanged";
    item.status = null;
    return undefined;
  }
  item.action = "update";
  item.status = "pending";
  return write(key, id, update, item, dependsOn);
}

/**
 * The write of a product planned as a whole body: created by its keyed upsert,
 * or, stored, sent whole again (the upsert changes only what differs). Clearing
 * a stored trial takes `null`, so a PATCH by id. Sets the item's action, status
 * and Creem id, and records a stored product whose billing period changes in
 * the run. With `keepTrial`, for a source that maps no trials, a stored
 * trial stays.
 */
export function plannedProductWrite(
  run: PlanRun,
  key: string,
  body: ProductBody,
  existing: ProductEntity | undefined,
  item: MigrationItem,
  { keepTrial = false } = {},
): MigrationRequest {
  item.status = "pending";
  if (!existing) {
    item.action = "create";
    return { type: "upsert_product", key, request: { createProductRequestEntity: body } };
  }
  if (billingPeriodKey(existing) !== billingPeriodKey(body)) run.periodChanges.add(key);
  item.creem_id = existing.id;
  item.action = "update";
  const clearsTrial = !keepTrial && Boolean(existing.trialPeriodDays) && !body.trialPeriodDays;
  if (!item.adopted_from && !clearsTrial)
    return { type: "upsert_product", key, request: { createProductRequestEntity: body } };
  const { externalId: _key, ...update } = body;
  return productWrite(
    key,
    existing.id,
    { ...update, ...(clearsTrial ? { trialPeriodDays: null } : {}) },
    item,
  );
}

/**
 * A new discount: skipped when a stored discount already holds the source's
 * `code` (`code_taken`), else created by its keyed upsert. `undefined` when
 * skipped. The code is the source's, not the body's: a body leaves out a code
 * Creem should generate, and an empty one still collides with an empty one.
 */
export function discountCreate(
  run: PlanRun,
  key: string,
  body: DiscountBody,
  code: string | undefined,
  discounts: DiscountEntity[],
  item: MigrationItem,
  dependsOn?: string[],
): MigrationRequest | undefined {
  const [taken] = discountsWithCode(discounts, code);
  if (taken) {
    item.creem_id = taken.id;
    item.reason = issue(
      "code_taken",
      `${run.creem} discount ${taken.id} already uses the code ${code}.`,
    );
    return undefined;
  }
  item.action = "create";
  item.status = "pending";
  return {
    type: "upsert_discount",
    key,
    request: { createDiscountRequestEntity: body },
    ...(dependsOn ? { dependsOn } : {}),
  };
}

/**
 * The update of a stored discount planned as a whole body. `kept` are the
 * stored products that stay (`storedProductsKept`); the migrated ones the
 * discount lacks (`missing`) are added by key. The set is sent whenever it
 * changes, or when a stored product's period changes in this run on a
 * repeating discount, which puts back the products the period guard took off
 * and the count fits. A limit or an end date the body drops is cleared; a
 * limit below Creem's own redemptions is raised to them with a warning.
 */
export function discountChanges(
  run: PlanRun,
  body: DiscountBody,
  existing: DiscountEntity,
  kept: string[],
  keyOfProductId: Map<string, string>,
  warnings: MigrationIssue[],
): { update: DiscountUpdate; missing: string[] } {
  const stored = existing.appliesToProducts ?? [];
  const storedKeys = new Set(kept.map((id) => keyOfProductId.get(id)));
  const missing = (body.appliesToProductExternalIds ?? []).filter((k) => !storedKeys.has(k));
  const periodChanged =
    existing.duration === "repeating" &&
    stored.some((id) => run.periodChanges.has(keyOfProductId.get(id) ?? ""));
  const { externalId: _key, appliesToProductExternalIds: _keys, ...fields } = body;
  const update: DiscountUpdate = { ...fields };
  if (missing.length || kept.length < stored.length || periodChanged) {
    update.appliesToProducts = kept;
    if (missing.length) update.appliesToProductExternalIds = missing;
  }
  // Clearing a limit or an end date takes `null`, which only a PATCH by id sends.
  if (existing.maxRedemptions != null && body.maxRedemptions === undefined)
    update.maxRedemptions = null;
  if (existing.expiryDate && !body.expiryDate) update.expiryDate = null;
  // Creem refuses a limit below its own redemptions (`max_redemptions_below_redeemed`).
  const redeemed = existing.redeemCount ?? 0;
  if (body.maxRedemptions !== undefined && redeemed > body.maxRedemptions) {
    warnings.push(
      issue(
        "discount_redemptions_exhausted",
        `${run.source} and ${run.creem} together used the redemption limit, so the ${run.creem} limit becomes its ${redeemed} redemptions so far and the code can't be redeemed again.`,
      ),
    );
    update.maxRedemptions = redeemed;
  }
  return { update, missing };
}

/**
 * The removal-only update that takes the stored products a discount no longer
 * keeps off it, sent before any product write; `undefined` when it keeps them
 * all, or none (the discount's own update then names its whole set).
 */
export function detachRequest(
  key: string,
  existing: DiscountEntity,
  kept: string[],
  keyOfProductId: Map<string, string>,
): MigrationRequest | undefined {
  const detached = (existing.appliesToProducts ?? []).filter((id) => !kept.includes(id));
  if (!detached.length || !kept.length) return undefined;
  return {
    type: "detach_discount_products",
    key,
    request: { id: existing.id, updateDiscountRequestEntity: { appliesToProducts: kept } },
    removed: detached.map((id) => keyOfProductId.get(id) ?? id),
  };
}

// ---- what the merchant added in Creem

/** A stored feature sent back as it is, so a per-type replace keeps it. */
export function keepFeature(feature: FeatureEntity): Feature | undefined {
  const base = { id: feature.id, description: feature.description };
  if (feature.type === "licenseKey" && feature.licenseKey)
    return { ...base, type: "licenseKey", licenseKey: feature.licenseKey };
  if (feature.type === "custom")
    return { ...base, type: "custom", privateNote: feature.privateNote ?? "" };
  if (feature.type === "customerCredits" && feature.customerCredits)
    return { ...base, type: "customerCredits", customerCredits: feature.customerCredits };
  if (feature.type === "file" && feature.file)
    return {
      ...base,
      type: "file",
      file: { files: feature.file.files.map((f) => ({ id: f.id })) },
    };
  return undefined;
}

/**
 * Puts the migrated features on a planned body. `features` replaces the stored
 * features of each type it names, so the merchant's other features of those
 * types are sent back as they are; an unkeyed one is reported (`feature_kept`)
 * unless `reportKept` is off. Only a stored feature with a migrated feature's
 * key is replaced.
 */
export function setFeatures(
  run: PlanRun,
  body: ProductBody,
  features: Feature[],
  existing: ProductEntity | undefined,
  item: MigrationItem,
  { reportKept = true } = {},
): void {
  if (!features.length) return;
  const types = new Set(features.map((f) => f.type));
  const keys = new Set(features.flatMap((f) => (f.externalId ? [f.externalId] : [])));
  for (const stored of existing?.features ?? []) {
    if (!types.has(stored.type as Feature["type"])) continue;
    if (stored.externalId && keys.has(stored.externalId)) continue;
    const kept = keepFeature(stored);
    if (!kept) continue;
    features.push(kept);
    if (reportKept && !stored.externalId)
      item.warnings.push(
        issue(
          "feature_kept",
          `${run.creem} feature ${stored.id} (${stored.type}) has no key, so it stays next to the migrated one. Remove it in ${run.creem} if it's the same.`,
        ),
      );
  }
  body.features = features;
  item.features = features.flatMap((f) => (f.externalId ? [f.externalId] : []));
}

/** The `tax_category_not_updatable` warning: the API can't change a stored tax category. */
export const taxCategoryWarning = (run: PlanRun, stored: string, planned: string | undefined) =>
  issue(
    "tax_category_not_updatable",
    `The tax category is ${stored} in ${run.creem} and ${planned} from ${run.source}; the API cannot change it, so change it in the dashboard.`,
  );

/**
 * What a planned body sent to a stored product must keep or say. `usage_prices`
 * is the complete set, so the merchant's own usage prices are sent back; a
 * stored pay-what-you-want one-time product the source prices fixed is set
 * back to fixed. A tax category the body names and the store holds otherwise
 * can't change, and an archived Creem product stays archived: both warn.
 */
export function keepStored(
  run: PlanRun,
  body: ProductBody,
  existing: ProductEntity | undefined,
  item: MigrationItem,
  metersByKey: Map<string, MeterApiResponseDto> = new Map(),
): void {
  if (existing && body.usagePrices) {
    const ours = new Set(
      body.usagePrices.map((u) => u.meterId ?? metersByKey.get(u.meterExternalId ?? "")?.id),
    );
    for (const u of existing.usagePrices ?? [])
      if (!ours.has(u.meterId)) body.usagePrices.push({ ...u, cap: u.cap ?? null });
  }
  if (existing?.payWhatYouWant && !body.payWhatYouWant && body.billingType === "onetime")
    body.payWhatYouWant = false;
  if (existing && body.taxCategory !== undefined && existing.taxCategory !== body.taxCategory)
    item.warnings.push(taxCategoryWarning(run, existing.taxCategory, body.taxCategory));
  if (existing?.status === "archived" && body.status !== "archived")
    item.warnings.push(
      issue("creem_product_archived", `The ${run.creem} product is archived; it stays archived.`),
    );
}

// ---- files

/** A source file a file feature delivers. */
export interface SourceFile {
  /** The key of its file item and upload. */
  key: string;
  /** Its id in the source. */
  id: string;
  name: string;
  /** The source product it is migrated for. */
  productId: string;
  /** Its SHA-256, to find a stored copy; the `digest`'s when unset. */
  sha256?: string;
  /** The local copy the run uploads when no stored copy is found. */
  digest?: { contentType: string; size: number; sha256: string };
  /** Why it isn't migrated at all, before a stored copy is looked for. */
  skip?: MigrationIssue;
  /** Why it isn't migrated when there's neither a stored copy nor a `digest`. */
  unavailable: MigrationIssue;
}

/**
 * Plans the file features of a run against the files of the whole store. A
 * file the stored feature holds (same name and SHA-256) is kept; one another
 * stored product holds is reused, never uploaded again; any other is uploaded
 * from its local copy in the real run, once per run. Every file gets one item
 * in `items`, and its upload is in `uploads`.
 */
export function filePlanner(run: PlanRun, products: ProductEntity[]) {
  const items = new Map<string, MigrationItem>();
  const uploads: MigrationRequest[] = [];
  const nameAndHash = (name: string, sha256: string | null | undefined) =>
    sha256 ? `${name}\0${sha256}` : undefined;
  const creemFiles = new Map<string, string>();
  for (const p of products)
    for (const f of p.features ?? [])
      for (const stored of f.type === "file" ? (f.file?.files ?? []) : []) {
        const key = nameAndHash(stored.fileName, stored.sha256);
        if (key && !creemFiles.has(key)) creemFiles.set(key, stored.id);
      }

  /**
   * The file feature keyed `externalId`, or `undefined` without a file. A
   * stored file the source no longer lists stays, so past buyers keep their
   * download (`file_kept`, naming the feature as `owner`). A stored feature
   * keeps its description.
   */
  function feature(
    externalId: string,
    description: string,
    files: SourceFile[],
    existing: ProductEntity | undefined,
    owner: string,
    warnings: MigrationIssue[],
  ): Feature | undefined {
    const stored = existing?.features?.find(
      (f) => f.type === "file" && f.externalId === externalId,
    );
    const storedFiles = stored?.file?.files ?? [];
    const kept = new Set<string>();
    const ids: { id: string }[] = [];
    for (const file of files) {
      const item =
        items.get(file.key) ??
        newItem({
          kind: "file",
          key: file.key,
          name: file.name,
          source: { type: "file", id: file.id, product_id: file.productId },
          action: "skip",
        });
      items.set(file.key, item);
      if (file.skip) {
        item.reason = file.skip;
        continue;
      }
      const sha256 = file.sha256 ?? file.digest?.sha256;
      const same = storedFiles.find((f) => f.fileName === file.name && f.sha256 === sha256);
      const reused = same?.id ?? creemFiles.get(nameAndHash(file.name, sha256) ?? "");
      if (reused) {
        if (same) kept.add(same.id);
        ids.push({ id: reused });
        if (item.action === "skip")
          Object.assign(item, { action: "unchanged", creem_id: reused, reason: null });
        continue;
      }
      if (!file.digest) {
        item.reason = file.unavailable;
        continue;
      }
      ids.push({ id: `${UPLOAD_PREFIX}${file.key}` });
      if (item.status === "pending") continue;
      Object.assign(item, { action: "create", status: "pending", reason: null });
      uploads.push({
        type: "upload_file",
        key: file.key,
        sourceFileId: file.id,
        request: {
          purpose: "product_file",
          filename: file.name,
          contentType: file.digest.contentType,
          size: file.digest.size,
          sha256: file.digest.sha256,
        },
      });
    }
    for (const f of storedFiles)
      if (!kept.has(f.id)) {
        ids.push({ id: f.id });
        warnings.push(
          issue(
            "file_kept",
            `${run.creem} file ${f.id} (${f.fileName}) isn't one of ${owner} files; it stays in the feature. Remove it in ${run.creem} if buyers shouldn't get it.`,
          ),
        );
      }
    if (!ids.length) return undefined;
    return {
      type: "file",
      externalId,
      description: stored?.description ?? description,
      file: { files: ids },
    };
  }

  return { items, uploads, feature };
}

// ---- meters

export type MeterBody = CreateMeterApiRequestDto & {
  filter: NonNullable<CreateMeterApiRequestDto["filter"]>;
  unitLabel: string;
};

/**
 * A mapped meter against the stored one with its key. Creem ignores a changed
 * event name, so usage would go on counting the stored one: the meter fails,
 * with the products priced on it. A stored meter keeps its unit label, which
 * also names its credit bucket (`unit_label_not_writable`, in the words of
 * `unitLabelKept` when the source has its own), so the body sends none; it gets the filter even when empty, since a sent filter replaces the
 * stored one. `unitLabel` is the label the meter has after the run.
 */
export function meterWrite(
  run: PlanRun,
  body: MeterBody,
  existing: MeterApiResponseDto | undefined,
  warnings: MigrationIssue[],
  {
    unitLabelKept = (planned: string, stored: string) =>
      `The ${run.source} unit label is "${planned}"; the ${run.creem} meter keeps "${stored}", which can't change and names the credit bucket of its credit features.`,
  } = {},
): { body: CreateMeterApiRequestDto; unitLabel: string } | { fail: MigrationError } {
  if (existing && existing.eventName !== body.eventName)
    return {
      fail: {
        code: "meter_event_name_changed",
        message: `The ${run.source} meter counts the event "${body.eventName}"; the ${run.creem} meter counts "${existing.eventName}", and a meter's event name can't change. Neither the meter nor the products priced on it are written.`,
        status: null,
        hint: `Send the events to ${run.creem} as "${existing.eventName}", or create a ${run.creem} meter for "${body.eventName}" and move the usage prices to it by hand.`,
      },
    };
  const { unitLabel } = body;
  if (existing && existing.unitLabel !== unitLabel)
    warnings.push(issue("unit_label_not_writable", unitLabelKept(unitLabel, existing.unitLabel)));
  const write: CreateMeterApiRequestDto = { ...body };
  if (!body.filter.clauses.length && !existing) delete write.filter;
  if (existing) delete write.unitLabel;
  return { body: write, unitLabel: existing?.unitLabel ?? unitLabel };
}

/**
 * Plans the meters a run writes by keyed upsert: an item each, skipped or
 * failed as `map` says. `unitLabels` and `failed` are by source id: the label
 * of each written meter for the credit features on it, and the stored meters
 * this run can't write, whose products fail too.
 */
export function planMeters<M>(
  meters: M[],
  metersByKey: Map<string, MeterApiResponseDto>,
  describe: (meter: M) => { key: string; id: string; name: string },
  map: (
    meter: M,
    existing: MeterApiResponseDto | undefined,
    warnings: MigrationIssue[],
  ) =>
    | { body: CreateMeterApiRequestDto; unitLabel: string }
    | { skip: MigrationIssue }
    | {
        fail: MigrationError;
      },
) {
  const items: MigrationItem[] = [];
  const requests: MigrationRequest[] = [];
  const unitLabels = new Map<string, string>();
  const failed = new Set<string>();
  for (const meter of meters) {
    const { key, id, name } = describe(meter);
    const item = newItem({
      kind: "meter",
      key,
      name,
      source: { type: "meter", id },
      action: "skip",
    });
    items.push(item);
    const existing = metersByKey.get(key);
    if (existing) item.creem_id = existing.id;
    const mapped = map(meter, existing, item.warnings);
    if ("skip" in mapped) {
      item.reason = mapped.skip;
      continue;
    }
    if ("fail" in mapped) {
      Object.assign(item, { action: "update", status: "failed", error: mapped.fail });
      failed.add(id);
      continue;
    }
    unitLabels.set(id, mapped.unitLabel);
    item.action = existing ? "update" : "create";
    item.status = "pending";
    requests.push({
      type: "upsert_meter",
      key,
      request: { createMeterApiRequestDto: mapped.body },
    });
  }
  return { items, requests, unitLabels, failed };
}

// ---- the plan

/** What a source has that no migrator migrates, each with the `out_of_scope` reason. */
export const outOfScope = (entries: [kind: string, message: string][]) =>
  entries.map(([kind, message]) => ({ kind, reason: issue("out_of_scope", message) }));

/**
 * The plan of a run: its report, the answers no item looked at rejected (call
 * once every item is matched), and the stored group of each Creem product.
 * Unless `guardPeriods` is off, a product whose billing period changes leaves
 * every stored repeating discount first (`guardPeriodChanges`).
 */
export function finishPlan(
  creemCatalog: CreemCatalog,
  plan: {
    source: MigrationReport["source"];
    items: MigrationItem[];
    notMigrated: MigrationReport["not_migrated"];
    requests: MigrationRequest[];
    matchers: AdoptionMatcher[];
  },
  { guardPeriods = true } = {},
): MigrationPlan {
  for (const matcher of plan.matchers) matcher.finish();
  const report: MigrationReport = {
    schema: MIGRATION_REPORT_SCHEMA,
    version: MIGRATION_REPORT_VERSION,
    source: plan.source,
    mode: "plan",
    summary: summarize(plan.items),
    items: plan.items,
    proposals: plan.matchers.flatMap((m) => m.proposals),
    not_migrated: plan.notMigrated,
    fetch_failures: [],
  };
  const result: MigrationPlan = {
    requests: plan.requests,
    report,
    answerErrors: plan.matchers.flatMap((m) => m.answerErrors),
    productGroupOf: Object.fromEntries(
      creemCatalog.productGroups.flatMap((g) =>
        g.products.map((p) => [p.id, { id: g.id, externalId: g.externalId }]),
      ),
    ),
  };
  return guardPeriods ? guardPeriodChanges(result, creemCatalog) : result;
}
