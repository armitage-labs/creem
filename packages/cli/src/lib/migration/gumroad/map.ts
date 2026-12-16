import type { DiscountEntity, ProductEntity } from "creem/models/components";
import type {
  CreateDiscountRequest,
  CreateProductRequest,
  UpdateDiscountRequest,
} from "creem/models/operations";
import { billing, FULL_DISCOUNT_CYCLES } from "../billing";
import type { CreemCatalog } from "../catalog";
import { htmlToText } from "../lemon-squeezy/map";
import { guardPeriodChanges } from "../period-guard";
import {
  UPLOAD_PREFIX,
  adoptionMatcher,
  clearsField,
  issue,
  sameName,
  type MigrationPlan,
  type MigrationRequest,
} from "../plan";
import { keepFeature } from "../polar/map";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  newItem,
  summarize,
  type MigrationIssue,
  type MigrationItem,
  type MigrationReport,
} from "../report";
import type { GumroadObjects, GumroadOfferCode, GumroadProduct } from "./source";

type ProductBody = CreateProductRequest["createProductRequestEntity"];
type Feature = NonNullable<ProductBody["features"]>[number];
type DiscountBody = CreateDiscountRequest["createDiscountRequestEntity"];

export interface FromGumroadOptions {
  now?: Date;
  /** Answers to adoption proposals by id (`adopt:<key>`): a Creem id, or `new`. */
  adoption?: Record<string, string>;
  /** Write unpublished Gumroad products as archived Creem products instead of skipping them. */
  includeArchived?: boolean;
}

/**
 * Creem keys (`external_id`) allow `[A-Za-z0-9_.:-]`; Gumroad ids are
 * base64-like and may hold `=`, `+` and `/`. Every character outside the
 * allowed set, and `.` itself, becomes `.` and two hex digits per UTF-8 byte
 * (`=` → `.3D`), so the encoding is reversible: two ids never share a key.
 * The kind prefix (`gumroad_product_`, `gumroad_offer_`, `gumroad_file_`)
 * keeps products, codes and files apart.
 */
export function encodeGumroadId(id: string): string {
  return [...Buffer.from(id, "utf8")]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      return /[A-Za-z0-9_:-]/.test(char)
        ? char
        : `.${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    })
    .join("");
}
export const productKey = (id: string) => `gumroad_product_${encodeGumroadId(id)}`;
export const offerKey = (id: string) => `gumroad_offer_${encodeGumroadId(id)}`;
export const fileKey = (id: string) => `gumroad_file_${encodeGumroadId(id)}`;

const NOT_MIGRATED: [string, string][] = [
  ["customers", "Customers are not migrated: the migrator reads no customers."],
  ["subscriptions", "Subscriptions are not migrated; move subscribers as the guide describes."],
  ["sales", "Sales are not migrated; export them from Gumroad."],
  ["license_keys", "License keys already issued in Gumroad are not migrated."],
  ["workflows", "Workflows and their emails are not migrated; set up emails in Creem."],
  ["webhooks", "Webhooks (resource subscriptions) are not migrated; add your endpoint in Creem."],
];

/** Gumroad's membership recurrences as Creem billing periods. */
const RECURRENCES: Record<string, [string, number]> = {
  monthly: ["month", 1],
  quarterly: ["month", 3],
  biannually: ["month", 6],
  yearly: ["year", 1],
  every_two_years: ["month", 24],
};

const DISCOUNT_CODE_MAX = 14;

/**
 * A Gumroad product as a Creem product body, or why it is skipped. Pure and
 * without the Creem catalog, so the source reads files only for products the
 * plan writes.
 */
export function mapProduct(
  product: GumroadProduct,
  includeArchived: boolean,
): { body: ProductBody; warnings: MigrationIssue[] } | { skip: MigrationIssue } {
  const skip = (code: string, message: string) => ({ skip: issue(code, message) });
  if (product.deleted) return skip("deleted", "The product is deleted in Gumroad.");
  if (!product.published && !includeArchived)
    return skip(
      "unpublished",
      "The product is unpublished in Gumroad (--include-archived writes it archived).",
    );
  if (product.bundle_products?.length)
    return skip("bundle_unsupported", "The product is a bundle; Creem has no bundles.");
  if (product.require_shipping)
    return skip("physical_unsupported", "The product is physical; Creem sells digital products.");
  if (product.is_in_preorder_state)
    return skip(
      "preorder_unsupported",
      "The product is a preorder that isn't released; run the migration again once it is.",
    );
  const categories = product.variants ?? [];
  if (categories.length > 1)
    return skip(
      "multiple_variant_categories",
      `The product has ${categories.length} variant categories; a Creem product has one price.`,
    );
  if (categories.length || product.is_tiered_membership)
    return skip(
      "variant_ids_unavailable",
      "Gumroad's API answers variant options and membership tiers without an id, and the migrator keys every Creem product by a Gumroad id, never by a name. Create the products in Creem.",
    );
  const currency = product.currency.toUpperCase();
  if (currency !== "USD" && currency !== "EUR")
    return skip(
      "currency_unsupported",
      `The product is priced in ${currency}; Creem prices are in USD or EUR, and the migrator converts no currency.`,
    );
  const warnings: MigrationIssue[] = [];
  const amount = product.price;
  const pwyw = Boolean(product.customizable_price);
  const body: ProductBody = {
    externalId: productKey(product.id),
    name: product.name,
    description: htmlToText(product.description) || product.name,
    price: amount,
    currency,
    billingType: product.subscription_duration ? "recurring" : "onetime",
  };
  if (product.subscription_duration) {
    const [unit, count] = RECURRENCES[product.subscription_duration] ?? [];
    if (!unit)
      return skip(
        "billing_interval_unsupported",
        `Gumroad bills the membership "${product.subscription_duration}", which the migrator doesn't know.`,
      );
    if (amount === 0)
      return skip("free_recurring_unsupported", "Creem refuses a recurring product at price 0.");
    const period = billing(unit, count);
    if ("skip" in period) return period;
    Object.assign(body, period);
    if (pwyw)
      warnings.push(
        issue(
          "pwyw_recurring_unsupported",
          `Pay what you want is one-time only in Creem; the membership gets its minimum price, ${amount} cents, as a fixed price.`,
        ),
      );
  } else if (pwyw && amount === 0)
    warnings.push(
      issue(
        "pwyw_free",
        "Buyers pay what they want from 0 in Gumroad; Creem's pay what you want starts at 100, so the product is free in Creem.",
      ),
    );
  else if (pwyw) {
    if (amount < 100)
      return skip(
        "pwyw_minimum_below_100",
        `Creem's pay what you want starts at a minimum of 100; this one is ${amount}. Set the product up in Creem.`,
      );
    body.payWhatYouWant = true;
  }
  if (amount !== 0 && amount < 100)
    return skip(
      "price_below_minimum",
      `Creem prices are 0 or at least 100 (one whole unit); this one is ${amount}.`,
    );
  if (!product.published) body.status = "archived";
  if (Object.keys(product.purchasing_power_parity_prices ?? {}).length)
    warnings.push(
      issue(
        "ppp_prices_not_migrated",
        "Gumroad's purchasing power parity prices are not migrated: every buyer pays the base price.",
      ),
    );
  if (product.custom_fields?.length)
    warnings.push(
      issue(
        "custom_fields_not_migrated",
        "The checkout custom fields are not migrated; add them in Creem.",
      ),
    );
  if (product.max_purchase_count != null)
    warnings.push(
      issue(
        "purchase_limit_not_migrated",
        `Gumroad limits the product to ${product.max_purchase_count} sales; Creem has no such limit.`,
      ),
    );
  if (product.thumbnail_url || product.covers?.length)
    warnings.push(
      issue("image_not_migrated", "The product images are not migrated; add them in Creem."),
    );
  return { body, warnings };
}

/** Why the plan skips a product, before it reads the product's files. */
export function productSkip(
  product: GumroadProduct,
  includeArchived: boolean,
): MigrationIssue | undefined {
  const mapped = mapProduct(product, includeArchived);
  return "skip" in mapped ? mapped.skip : undefined;
}

function differences(p: ProductEntity, body: ProductBody): string[] {
  const gumroad = (value: unknown) => ` (Gumroad: ${String(value)})`;
  const list: string[] = [];
  if (p.price !== body.price) list.push(`price ${p.price}${gumroad(body.price)}`);
  if (p.currency.toUpperCase() !== body.currency)
    list.push(`currency ${p.currency}${gumroad(body.currency)}`);
  if (p.billingType !== body.billingType)
    list.push(`billing type ${p.billingType}${gumroad(body.billingType)}`);
  else if (p.billingPeriod !== body.billingPeriod)
    list.push(`billing period ${p.billingPeriod}${gumroad(body.billingPeriod)}`);
  if (p.status === "archived") list.push("archived");
  return list;
}

/**
 * The Creem discount for an offer code, or `undefined` with the skip reason on
 * the item. `migrated` are the migrated products by Gumroad id; `productIds`
 * the products under whose list the code appeared.
 */
function planDiscount(
  code: GumroadOfferCode,
  productIds: string[],
  migrated: Map<string, { key: string; currency: string }>,
  now: Date,
  item: MigrationItem,
): (DiscountBody & { code: string }) | undefined {
  const skip = (reason: string, message: string) => {
    item.reason = issue(reason, message);
    return undefined;
  };
  if (code.name.length > DISCOUNT_CODE_MAX)
    return skip(
      "discount_code_too_long",
      `Creem codes have at most ${DISCOUNT_CODE_MAX} characters; ${code.name} has ${code.name.length}. Create it in Creem with a shorter code.`,
    );
  if (code.expires_at && Date.parse(code.expires_at) <= now.getTime())
    return skip("discount_expired", `The code expired at ${code.expires_at}.`);
  if (code.valid_at && Date.parse(code.valid_at) > now.getTime())
    return skip(
      "start_date_unsupported",
      `The code is valid from ${code.valid_at}; a Creem discount is valid once it exists. Run the migration again from then.`,
    );
  if (code.minimum_amount_cents)
    return skip(
      "minimum_amount_unsupported",
      `The code needs a purchase of at least ${code.minimum_amount_cents} cents; Creem discounts have no minimum amount.`,
    );
  // Gumroad's limit is for the code's lifetime and Creem counts from zero: only what's left carries over.
  const remaining =
    code.max_purchase_count == null ? undefined : code.max_purchase_count - (code.times_used ?? 0);
  if (remaining !== undefined && remaining <= 0)
    return skip("discount_used_up", `All ${code.max_purchase_count} uses are used in Gumroad.`);
  const body: DiscountBody & { code: string } = {
    externalId: offerKey(code.id),
    name: code.name,
    code: code.name,
    type: "percentage",
    duration: "forever",
  };
  let currency: string | undefined;
  if (code.percent_off != null) {
    if (code.percent_off < 1 || code.percent_off > 100)
      return skip(
        "discount_amount_unsupported",
        `Creem percentages are 1 to 100; this code takes ${code.percent_off}% off.`,
      );
    body.percentage = code.percent_off;
  } else {
    currency = (code.currency_type ?? "").toUpperCase();
    if (currency !== "USD" && currency !== "EUR")
      return skip("currency_unsupported", `The code is in ${currency}; Creem's are in USD or EUR.`);
    if (!code.amount_cents || code.amount_cents < 1)
      return skip("discount_amount_unsupported", "The code takes no amount off.");
    Object.assign(body, { type: "fixed", amount: code.amount_cents, currency });
  }
  const scope = code.universal ? [...migrated.keys()] : productIds;
  const inScope = scope.flatMap((id) => migrated.get(id) ?? []);
  const applies = inScope.filter((p) => !currency || p.currency === currency).map((p) => p.key);
  const missing = scope.filter((id) => !migrated.has(id));
  if (!applies.length)
    return skip(
      "discount_products_not_migrated",
      inScope.length
        ? `None of the code's migrated products is in ${currency}, and Creem converts no amount.`
        : "None of the code's products is migrated.",
    );
  if (code.universal)
    item.warnings.push(
      issue(
        "applies_to_migrated_products",
        `Gumroad applies the code to every product, also to later ones; in Creem it applies to the ${applies.length} migrated products. Add new products to it in Creem.`,
      ),
    );
  else if (missing.length)
    item.warnings.push(
      issue(
        "discount_products_partially_migrated",
        `The code applies only to the migrated products; not migrated: ${missing.join(", ")}.`,
      ),
    );
  if (applies.length < inScope.length)
    item.warnings.push(
      issue(
        "discount_currency_products_excluded",
        `A fixed discount is in one currency: it leaves out the migrated products not in ${currency}.`,
      ),
    );
  item.warnings.push(
    issue(
      "discount_duration_assumed",
      "Gumroad's API answers neither how many membership payments the code discounts nor the products it excludes. It applies forever, to every renewal, so no buyer pays more than in Gumroad; check its duration and products in Creem.",
    ),
  );
  if (body.percentage === 100) {
    // Creem refuses a 100% discount forever and asks for its longest repeating one.
    body.duration = "repeating";
    body.durationInMonths = FULL_DISCOUNT_CYCLES;
    item.warnings.push(
      issue(
        "discount_forever_repeating",
        `Creem has no 100% discount forever; it becomes repeating for ${FULL_DISCOUNT_CYCLES} billing cycles, as Creem advises.`,
      ),
    );
  }
  if (code.auto_apply)
    item.warnings.push(
      issue(
        "auto_apply_not_migrated",
        "Gumroad applies the code without buyers entering it; in Creem buyers enter the code.",
      ),
    );
  if (remaining !== undefined) body.maxRedemptions = remaining;
  if (code.expires_at) body.expiryDate = new Date(code.expires_at);
  body.appliesToProductExternalIds = applies;
  return body;
}

/**
 * The migration plan for a Gumroad catalog: one Creem product per published
 * product without variants, one file feature per uploaded file, and one
 * discount per offer code. Every object is keyed by its Gumroad id and sent
 * whole as a keyed upsert; Creem's dry run says which fields an update
 * changes, or that it is unchanged.
 */
export function fromGumroad(
  objects: GumroadObjects,
  creemCatalog: CreemCatalog,
  options: FromGumroadOptions = {},
): MigrationPlan {
  const adoption = adoptionMatcher(options.adoption ?? {});
  const byKey = <T extends { externalId: string | null }>(list: T[]) =>
    new Map(list.filter((o) => o.externalId).map((o) => [o.externalId as string, o]));
  const productsByKey = byKey<ProductEntity>(creemCatalog.products);
  const discountsByKey = byKey<DiscountEntity>(creemCatalog.discounts);
  const requests: MigrationRequest[] = [];
  const uploads: MigrationRequest[] = [];
  const productItems: MigrationItem[] = [];
  const discountItems: MigrationItem[] = [];
  const fileItems = new Map<string, MigrationItem>();
  /** The migrated products, by Gumroad id. */
  const migrated = new Map<string, { key: string; currency: string }>();

  /**
   * One file feature per uploaded Gumroad file, keyed by the file id. A stored
   * file with the same name and SHA-256 is kept; any other is uploaded from the
   * downloaded copy in the real run.
   */
  const fileFeatures = (
    product: GumroadProduct,
    existing: ProductEntity | undefined,
    warnings: MigrationIssue[],
  ): Feature[] => {
    const features: Feature[] = [];
    for (const file of objects.details[product.id]?.files ?? []) {
      const key = fileKey(file.id);
      const name = file.name || file.id;
      const item = newItem({
        kind: "file",
        key,
        name,
        source: { type: "file", id: file.id, product_id: product.id },
        action: "skip",
      });
      fileItems.set(key, item);
      if (file.filetype === "link") {
        item.reason = issue(
          "file_link_unsupported",
          "The file is an external link; a Creem file feature holds uploaded files. Add the link to the product in Creem.",
        );
        continue;
      }
      if (file.stream_only)
        item.warnings.push(
          issue(
            "file_stream_only",
            "Gumroad lets buyers only stream or read this file; Creem buyers download it.",
          ),
        );
      const stored = existing?.features?.find((f) => f.type === "file" && f.externalId === key);
      const storedFiles = stored?.file?.files ?? [];
      const digest = objects.fileDigests[file.id];
      const same =
        digest && storedFiles.find((f) => f.fileName === name && f.sha256 === digest.sha256);
      const files: { id: string }[] = [];
      if (same) {
        files.push({ id: same.id });
        Object.assign(item, { action: "unchanged", creem_id: same.id });
      } else if (digest) {
        files.push({ id: `${UPLOAD_PREFIX}${key}` });
        Object.assign(item, { action: "create", status: "pending" });
        uploads.push({
          type: "upload_file",
          key,
          lsFileId: file.id,
          request: {
            purpose: "product_file",
            filename: name,
            contentType: digest.contentType,
            size: digest.size,
            sha256: digest.sha256,
          },
        });
      } else
        item.reason = issue(
          "file_not_downloaded",
          `The file couldn't be downloaded from Gumroad: ${objects.fileFailures[file.id] ?? "no download"}.`,
        );
      // A stored file Gumroad no longer lists stays, so past buyers keep their download.
      for (const f of storedFiles)
        if (f.id !== same?.id) {
          files.push({ id: f.id });
          warnings.push(
            issue(
              "file_kept",
              `Creem file ${f.id} (${f.fileName}) isn't the Gumroad file's current copy; it stays in the feature. Remove it in Creem if buyers shouldn't get it.`,
            ),
          );
        }
      if (files.length)
        features.push({
          type: "file",
          externalId: key,
          description: stored?.description ?? name,
          file: { files },
        });
    }
    return features;
  };

  for (const product of objects.products) {
    const key = productKey(product.id);
    const item = newItem({
      kind: "product",
      key,
      name: product.name,
      source: { type: "product", id: product.id },
      action: "skip",
    });
    productItems.push(item);
    const mapped = mapProduct(product, Boolean(options.includeArchived));
    if ("skip" in mapped) {
      item.reason = mapped.skip;
      continue;
    }
    const { body } = mapped;
    item.warnings.push(...mapped.warnings);
    if (objects.details[product.id]?.richContent)
      item.warnings.push(
        issue(
          "rich_content_not_migrated",
          "The product's rich content (the page buyers get after purchase) is not migrated; add it in Creem.",
        ),
      );
    const found = adoption.match(
      "product",
      key,
      productsByKey,
      creemCatalog.products,
      creemCatalog.products
        .filter((p) => sameName(p.name, product.name))
        .sort(
          (a, b) =>
            Number(a.billingType !== body.billingType) -
              Number(b.billingType !== body.billingType) ||
            Number(a.status === "archived") - Number(b.status === "archived") ||
            Math.abs(a.price - body.price!) - Math.abs(b.price - body.price!),
        ),
      (p) => differences(p, body),
      item,
    );
    if (found.rejected || found.pending) {
      item.creem_id = found.pending?.length === 1 ? found.pending[0].id : null;
      item.reason = found.rejected ?? adoption.unconfirmed("product", key, found.pending!);
      continue;
    }
    const existing = found.existing;
    const features = fileFeatures(product, existing, item.warnings);
    if (features.length) {
      // `features` replaces the stored file features: the merchant's own are sent back.
      const keys = new Set(features.map((f) => f.externalId));
      for (const stored of existing?.features ?? []) {
        if (stored.type !== "file" || keys.has(stored.externalId ?? undefined)) continue;
        const kept = keepFeature(stored);
        if (kept) features.push(kept);
      }
      body.features = features;
      item.features = features.flatMap((f) => (f.externalId ? [f.externalId] : []));
    }
    if (existing?.payWhatYouWant && !body.payWhatYouWant && body.billingType === "onetime")
      body.payWhatYouWant = false;
    if (existing?.status === "archived" && product.published)
      item.warnings.push(
        issue("creem_product_archived", "The Creem product is archived; it stays archived."),
      );
    migrated.set(product.id, { key, currency: product.currency.toUpperCase() });
    item.status = "pending";
    if (!existing) {
      item.action = "create";
      requests.push({ type: "upsert_product", key, request: { createProductRequestEntity: body } });
      continue;
    }
    item.creem_id = existing.id;
    item.action = "update";
    if (item.adopted_from) {
      const { externalId: _key, ...update } = body;
      requests.push({
        type: "adopt_product",
        key,
        request: { id: existing.id, updateProductRequestEntity: { externalId: key, ...update } },
      });
    } else
      requests.push({ type: "upsert_product", key, request: { createProductRequestEntity: body } });
  }

  // ---- discounts
  const keyOfProductId = new Map([
    ...creemCatalog.products
      .filter((p) => p.externalId)
      .map((p) => [p.id, p.externalId as string] as const),
    ...productItems
      .filter((i) => i.adopted_from && i.action !== "skip")
      .map((i) => [i.adopted_from as string, i.key] as const),
  ]);
  for (const { code, productIds } of objects.offerCodes) {
    const key = offerKey(code.id);
    const item = newItem({
      kind: "discount",
      key,
      name: code.name,
      source: { type: "offer_code", id: code.id },
      action: "skip",
    });
    discountItems.push(item);
    item.creem_id = discountsByKey.get(key)?.id ?? null;
    const body = planDiscount(code, productIds, migrated, options.now ?? new Date(), item);
    if (!body) continue;
    const found = adoption.match(
      "discount",
      key,
      discountsByKey,
      creemCatalog.discounts,
      creemCatalog.discounts.filter((d) => d.code.toUpperCase() === body.code.toUpperCase()),
      (d) =>
        [
          d.type !== body.type ? `type ${d.type} (Gumroad: ${body.type})` : "",
          d.duration !== body.duration ? `duration ${d.duration} (Gumroad: ${body.duration})` : "",
        ].filter(Boolean),
      item,
    );
    if (found.rejected || found.pending) {
      item.creem_id = found.pending?.length === 1 ? found.pending[0].id : null;
      item.reason = found.rejected ?? adoption.unconfirmed("discount", key, found.pending!);
      continue;
    }
    const existing = found.existing;
    item.status = "pending";
    if (!existing) {
      const taken = creemCatalog.discounts.find(
        (d) => d.code.toUpperCase() === body.code.toUpperCase(),
      );
      if (taken) {
        Object.assign(item, { creem_id: taken.id, status: null });
        item.reason = issue(
          "code_taken",
          `Creem discount ${taken.id} already uses the code ${body.code}.`,
        );
        continue;
      }
      item.action = "create";
      requests.push({
        type: "upsert_discount",
        key,
        request: { createDiscountRequestEntity: body },
      });
      continue;
    }
    // The stored products stay; the migrated ones it lacks are added by key.
    const stored = existing.appliesToProducts ?? [];
    const storedKeys = new Set(stored.map((id) => keyOfProductId.get(id)));
    const missing = (body.appliesToProductExternalIds ?? []).filter((k) => !storedKeys.has(k));
    const { externalId: _key, appliesToProductExternalIds: _keys, ...update } = body;
    const changes: UpdateDiscountRequest["updateDiscountRequestEntity"] = { ...update };
    if (missing.length) {
      changes.appliesToProducts = stored;
      changes.appliesToProductExternalIds = missing;
    }
    // Clearing a limit or an end date takes `null`, which only a PATCH by id sends.
    if (existing.maxRedemptions != null && body.maxRedemptions === undefined)
      changes.maxRedemptions = null;
    if (existing.expiryDate && !body.expiryDate) changes.expiryDate = null;
    item.creem_id = existing.id;
    item.action = "update";
    if (item.adopted_from || clearsField(changes))
      requests.push({
        type: item.adopted_from ? "adopt_discount" : "update_discount",
        key,
        request: {
          id: existing.id,
          updateDiscountRequestEntity: {
            ...(item.adopted_from ? { externalId: key } : {}),
            ...changes,
          },
        },
      });
    else
      requests.push({
        type: "upsert_discount",
        key,
        request: { createDiscountRequestEntity: { ...(changes as DiscountBody), externalId: key } },
      });
  }

  // Files of products this run doesn't write are reported too.
  for (const product of objects.products)
    for (const file of objects.details[product.id]?.files ?? [])
      if (!fileItems.has(fileKey(file.id)))
        fileItems.set(
          fileKey(file.id),
          newItem({
            kind: "file",
            key: fileKey(file.id),
            name: file.name || file.id,
            source: { type: "file", id: file.id, product_id: product.id },
            action: "skip",
            reason: issue("product_not_migrated", "The file's product isn't migrated."),
          }),
        );

  adoption.finish();
  const items = [...productItems, ...fileItems.values(), ...discountItems];
  const currencies = [...migrated.values()].map((p) => p.currency);
  const count = (c: string) => currencies.filter((x) => x === c).length;
  const report: MigrationReport = {
    schema: MIGRATION_REPORT_SCHEMA,
    version: MIGRATION_REPORT_VERSION,
    source: {
      provider: "gumroad",
      store_id: objects.user.id ?? objects.user.user_id ?? "",
      store_name: objects.user.name ?? "",
      currency: currencies.length ? (count("EUR") > count("USD") ? "EUR" : "USD") : null,
    },
    mode: "plan",
    summary: summarize(items),
    items,
    proposals: adoption.proposals,
    not_migrated: NOT_MIGRATED.map(([kind, message]) => ({
      kind,
      reason: issue("out_of_scope", message),
    })),
    fetch_failures: [],
  };
  // A product whose billing period changes leaves every stored repeating discount first.
  return guardPeriodChanges(
    {
      requests: [...uploads, ...requests],
      report,
      answerErrors: adoption.answerErrors,
      productGroupOf: Object.fromEntries(
        creemCatalog.productGroups.flatMap((g) =>
          g.products.map((p) => [p.id, { id: g.id, externalId: g.externalId }]),
        ),
      ),
    },
    creemCatalog,
  );
}
