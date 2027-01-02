import * as components from "creem/models/components";
import { stringify } from "yaml";
import type { CreemCatalog } from "../migration/catalog";

/**
 * ENG-4529: the catalog file (`creem.catalog.json`). One optional array per
 * kind; an entry is the request body of that kind's keyed upsert in the REST
 * field names, with `external_id` required. The CLI checks the entries with
 * the SDK's request schemas. The JSON Schema the file names in `$schema` is
 * generated from the same contract (scripts/sync-catalog-schema.mjs) and is
 * for editors only.
 */
export const CATALOG_FILE_NAME = "creem.catalog.json";
export const CATALOG_FILE_VERSION = 1;
/** Where editors fetch the schema: the file the published package carries, latest version. */
export const CATALOG_SCHEMA_URL =
  "https://unpkg.com/@creem_io/cli/schemas/creem.catalog.schema.json";

export type CatalogEntry = Record<string, unknown> & { external_id: string };
export interface CatalogFile {
  $schema: string;
  version: typeof CATALOG_FILE_VERSION;
  meters: CatalogEntry[];
  products: CatalogEntry[];
  product_groups: CatalogEntry[];
  discounts: CatalogEntry[];
}

export type CatalogKind = "meter" | "product" | "product_group" | "discount";

/** Something of the store that the file does not carry, and why. */
export interface CatalogNote {
  kind: CatalogKind;
  id: string;
  name: string;
  /** The item's key, when the note is about a part of a keyed item. */
  key: string | null;
  code: "no_key" | "archived_meter" | "feature_left_out" | "reference_by_id" | "not_expressible";
  message: string;
}

export interface CatalogFileResult {
  file: CatalogFile;
  notes: CatalogNote[];
}

type Wire = Record<string, unknown>;
const isWire = (value: unknown): value is Wire =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Copies the named fields that are set; a request body takes no `null` here. */
function pick(source: Wire, fields: readonly string[]): Wire {
  const out: Wire = {};
  for (const field of fields) {
    const value = source[field];
    if (value !== null && value !== undefined) out[field] = value;
  }
  return out;
}

/** Drops `null` members at every depth: the stored "not set" a request leaves out. */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (!isWire(value)) return value;
  const out: Wire = {};
  for (const [key, member] of Object.entries(value))
    if (member !== null && member !== undefined) out[key] = withoutNulls(member);
  return out;
}

/** Converts a stored `CustomField` into its `CustomFieldRequestEntity` body. */
function customFieldRequest(field: Wire): Wire {
  const out = pick(field, ["type", "key", "label", "optional"]);
  if (isWire(field.text)) {
    const text = pick(field.text, ["max_length"]);
    if (field.text.minimum_length !== null && field.text.minimum_length !== undefined)
      text.min_length = field.text.minimum_length;
    if (Object.keys(text).length) out.text = text;
  }
  if (isWire(field.checkbox)) {
    const checkbox = pick(field.checkbox, ["label"]);
    if (Object.keys(checkbox).length) out.checkbox = checkbox;
  }
  return out;
}

const PRODUCT_FIELDS = [
  "external_id",
  "name",
  "description",
  "status",
  "price",
  "currency",
  "billing_type",
  "billing_period",
  "recurring_interval",
  "recurring_interval_count",
  "trial_period_days",
  "trial_price",
  "pay_what_you_want",
  "suggested_price",
  "tax_mode",
  "tax_category",
  "business_net_pricing",
  "image_urls",
  "default_success_url",
  "abandoned_cart_recovery_enabled",
  "cancel_reason_email_enabled",
  "metadata",
] as const;
const USAGE_PRICE_FIELDS = [
  "unit_price",
  "free_allowance",
  "cap",
  "settlement_mode",
  "target_account",
  "target_account_name",
  "trial_usage_mode",
] as const;
const METER_FIELDS = [
  "external_id",
  "name",
  "event_name",
  "aggregation",
  "aggregation_property",
  "unit_label",
] as const;
const GROUP_FIELDS = [
  "external_id",
  "name",
  "description",
  "is_active",
  "upgrades_enabled",
  "upgrade_behavior",
  "upsells_enabled",
] as const;
const DISCOUNT_FIELDS = [
  "external_id",
  "name",
  "code",
  "type",
  "amount",
  "currency",
  "percentage",
  "duration",
  "duration_in_months",
  "max_redemptions",
  "expiry_date",
] as const;

/** The feature types the product upsert writes from a body alone, with their payload field. */
const FEATURE_PAYLOAD: Record<string, string> = {
  custom: "private_note",
  licenseKey: "license_key",
  customerCredits: "customer_credits",
};

function problemOf(error: unknown): string {
  const issues = (error as { issues?: { path: (string | number)[]; message: string }[] }).issues;
  if (Array.isArray(issues) && issues.length)
    return issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "(entry)"}: ${issue.message}`)
      .join("; ");
  return error instanceof Error ? error.message : String(error);
}

/**
 * Builds the file from the store's catalog. An item without an `external_id`
 * is not written (the command never invents a key); a part of a keyed item
 * that the upsert can't write back is left out of its entry. Both are noted.
 */
export function catalogFileFrom(catalog: CreemCatalog): CatalogFileResult {
  const notes: CatalogNote[] = [];
  const file: CatalogFile = {
    $schema: CATALOG_SCHEMA_URL,
    version: CATALOG_FILE_VERSION,
    meters: [],
    products: [],
    product_groups: [],
    discounts: [],
  };

  /** Adds the entry when the SDK's request schema of its kind accepts it. */
  const add = (
    section: CatalogEntry[],
    schema: { parse(value: unknown): unknown },
    about: Pick<CatalogNote, "kind" | "id" | "name" | "key">,
    entry: Wire,
  ) => {
    try {
      schema.parse(entry);
      section.push(entry as CatalogEntry);
    } catch (error) {
      notes.push({
        ...about,
        code: "not_expressible",
        message: `Left out: the stored ${about.kind.replace("_", " ")} is not a valid upsert body (${problemOf(error)}).`,
      });
    }
  };
  const noKey = (kind: CatalogKind, id: string, name: string, how: string) =>
    notes.push({
      kind,
      id,
      name,
      key: null,
      code: "no_key",
      message: `Left out: it has no key. ${how}`,
    });

  const meterKeys = new Map<string, string>();
  for (const meter of catalog.meters ?? []) {
    if (meter.externalId) meterKeys.set(meter.id, meter.externalId);
    const about = { kind: "meter" as const, id: meter.id, name: meter.name, key: meter.externalId };
    if (!meter.externalId) {
      noKey("meter", meter.id, meter.name, `creem meters update ${meter.id} --external-id <key>`);
      continue;
    }
    if (meter.status === "archived") {
      notes.push({
        ...about,
        code: "archived_meter",
        message: "Left out: the meter is archived, and a meter entry can't say so.",
      });
      continue;
    }
    const wire = components.MeterApiResponseDto$outboundSchema.parse(meter) as Wire;
    const entry = pick(wire, METER_FIELDS);
    if (isWire(wire.filter)) entry.filter = withoutNulls(wire.filter);
    add(file.meters, components.CreateMeterApiRequestDto$inboundSchema, about, entry);
  }

  const productKeys = new Map<string, string>();
  for (const product of catalog.products)
    if (product.externalId) productKeys.set(product.id, product.externalId);

  for (const product of catalog.products) {
    const about = {
      kind: "product" as const,
      id: product.id,
      name: product.name,
      key: product.externalId,
    };
    if (!product.externalId) {
      noKey(
        "product",
        product.id,
        product.name,
        `creem products update ${product.id} --external-id <key>`,
      );
      continue;
    }
    const wire = components.ProductEntity$outboundSchema.parse(product) as Wire;
    const entry = pick(wire, PRODUCT_FIELDS);
    // Creem returns the interval of every period, and takes it back only for `custom`.
    if (entry.billing_period !== "custom") {
      delete entry.recurring_interval;
      delete entry.recurring_interval_count;
    }
    if (Array.isArray(wire.custom_fields) && wire.custom_fields.length)
      entry.custom_fields = (wire.custom_fields as Wire[]).map(customFieldRequest);

    const usagePrices = Array.isArray(wire.usage_prices) ? (wire.usage_prices as Wire[]) : [];
    if (usagePrices.length)
      entry.usage_prices = usagePrices.map((price) => {
        const meterId = String(price.meter_id);
        const meterKey = meterKeys.get(meterId);
        if (!meterKey)
          notes.push({
            ...about,
            code: "reference_by_id",
            message: `Its usage price names meter ${meterId} by id, because the meter has no key. The entry applies to this environment only.`,
          });
        return {
          ...(meterKey ? { meter_external_id: meterKey } : { meter_id: meterId }),
          ...pick(price, USAGE_PRICE_FIELDS),
        };
      });

    const features = Array.isArray(wire.features) ? (wire.features as Wire[]) : [];
    const written: Wire[] = [];
    for (const feature of features) {
      const type = String(feature.type);
      const payload = FEATURE_PAYLOAD[type];
      if (!payload || feature[payload] === null || feature[payload] === undefined) {
        notes.push({
          ...about,
          code: "feature_left_out",
          message: `Its ${type} feature "${String(feature.description)}" is not in the entry: the file can't carry it. An apply leaves it as it is.`,
        });
        continue;
      }
      written.push({
        ...(feature.external_id ? { external_id: feature.external_id } : { id: feature.id }),
        type,
        description: feature.description,
        // As stored: a feature's settings use `null` for "no limit", and the request takes it.
        [payload]: feature[payload],
      });
      if (!feature.external_id)
        notes.push({
          ...about,
          code: "reference_by_id",
          message: `Its ${type} feature "${String(feature.description)}" is named by id, because it has no key. The entry applies to this environment only.`,
        });
    }
    if (written.length) entry.features = written;
    add(file.products, components.CreateProductRequestEntity$inboundSchema, about, entry);
  }

  for (const group of catalog.productGroups) {
    const about = {
      kind: "product_group" as const,
      id: group.id,
      name: group.name,
      key: group.externalId,
    };
    if (!group.externalId) {
      noKey(
        "product_group",
        group.id,
        group.name,
        `creem product-groups update ${group.id} --external-id <key>`,
      );
      continue;
    }
    const wire = components.ProductGroupEntity$outboundSchema.parse(group) as Wire;
    const entry = pick(wire, GROUP_FIELDS);
    entry.products = group.products.map((member) => {
      if (member.externalId) return { external_id: member.externalId };
      notes.push({
        ...about,
        code: "reference_by_id",
        message: `It names product ${member.id} by id, because the product has no key. The entry applies to this environment only.`,
      });
      return { id: member.id };
    });
    add(
      file.product_groups,
      components.CreateProductGroupRequestEntity$inboundSchema,
      about,
      entry,
    );
  }

  for (const discount of catalog.discounts) {
    const about = {
      kind: "discount" as const,
      id: discount.id,
      name: discount.name,
      key: discount.externalId,
    };
    if (!discount.externalId) {
      noKey(
        "discount",
        discount.id,
        discount.name,
        `creem discounts update ${discount.id} --data '{"externalId":"<key>"}'`,
      );
      continue;
    }
    const wire = components.DiscountEntity$outboundSchema.parse(discount) as Wire;
    const entry = pick(wire, DISCOUNT_FIELDS);
    const byKey: string[] = [];
    const byId: string[] = [];
    for (const productId of discount.appliesToProducts ?? []) {
      const key = productKeys.get(productId);
      if (key) byKey.push(key);
      else byId.push(productId);
    }
    if (byKey.length) entry.applies_to_product_external_ids = byKey;
    if (byId.length) {
      entry.applies_to_products = byId;
      notes.push({
        ...about,
        code: "reference_by_id",
        message: `It names ${byId.length === 1 ? "product" : "products"} ${byId.join(", ")} by id, because ${byId.length === 1 ? "it has" : "they have"} no key. The entry applies to this environment only.`,
      });
    }
    add(file.discounts, components.CreateDiscountRequestEntity$inboundSchema, about, entry);
  }

  return { file, notes };
}

/** The file's text: stable key order as built, two-space indent, a final newline. */
export function serializeCatalogFile(file: CatalogFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * The same file in YAML. The schema is named in the comment YAML editors read,
 * not in a `$schema` key. Long text is not folded, so a diff shows the line
 * that changed.
 */
export function serializeCatalogYaml(file: CatalogFile): string {
  const { $schema, ...catalog } = file;
  return `# yaml-language-server: $schema=${$schema}\n${stringify(catalog, { lineWidth: 0 })}`;
}
