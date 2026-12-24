import type {
  CreateMeterApiRequestDto,
  DiscountEntity,
  MeterApiResponseDto,
  ProductEntity,
  ProductGroupEntity,
} from "creem/models/components";
import type {
  CreateDiscountRequest,
  CreateProductRequest,
  UpdateDiscountRequest,
} from "creem/models/operations";
import { billing, FULL_DISCOUNT_CYCLES } from "../billing";
import type { CreemCatalog } from "../catalog";
import { billingPeriodKey, guardPeriodChanges } from "../period-guard";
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
import { storedProductsKept } from "../repeating";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  newItem,
  summarize,
  type MigrationError,
  type MigrationIssue,
  type MigrationItem,
  type MigrationReport,
} from "../report";
import {
  digitalFilesOf,
  type DodoCollection,
  type DodoDigitalFiles,
  type DodoDiscount,
  type DodoInterval,
  type DodoLicenseKeyConfig,
  type DodoMeter,
  type DodoMeterFilterCondition,
  type DodoObjects,
  type DodoPrice,
  type DodoProduct,
} from "./source";

type ProductBody = CreateProductRequest["createProductRequestEntity"];
type Feature = NonNullable<ProductBody["features"]>[number];
type UsagePrice = NonNullable<ProductBody["usagePrices"]>[number];
type DiscountBody = CreateDiscountRequest["createDiscountRequestEntity"];

/**
 * The CREEM key of a Dodo Payments id: the id itself where it fits CREEM's
 * `^[A-Za-z0-9_.:-]{1,255}$`, any other byte (and `.`) as `.XX` hex, so the
 * key always maps back to exactly one id.
 */
export function dodoKey(id: string): string {
  let key = "";
  for (const byte of Buffer.from(id, "utf8")) {
    const char = String.fromCharCode(byte);
    key += /[A-Za-z0-9_:-]/.test(char)
      ? char
      : `.${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return key;
}

/** The key of a Dodo Payments product, the only keys of products this migrator writes. */
const DODO_PRODUCT_KEY = /^pdt_[A-Za-z0-9_.:-]+$/;

export interface FromDodoOptions {
  now?: Date;
  /** Answers to adoption proposals by id (`adopt:<key>`): a CREEM id, or `new`. */
  adoption?: Record<string, string>;
  /** Write archived Dodo Payments products as archived CREEM products. */
  includeArchived?: boolean;
}

const NOT_MIGRATED: [string, string][] = [
  ["customers", "Customers are not migrated: the migrator reads no customers."],
  ["subscriptions", "Subscriptions are not migrated; move subscribers as the guide describes."],
  ["payments", "Payments and refunds are not migrated; export them from Dodo Payments."],
  ["license_keys", "License keys already issued in Dodo Payments are not migrated."],
  [
    "checkout_links",
    "Checkout sessions and payment links are not migrated; create checkouts in CREEM.",
  ],
  ["webhooks", "Webhooks are not migrated; add your endpoint in CREEM."],
  [
    "meter_events",
    "Meter usage history is not migrated: CREEM meters count the events sent to CREEM.",
  ],
];

type Operator = NonNullable<CreateMeterApiRequestDto["filter"]>["clauses"][number]["operator"];
const OPERATORS: Record<string, Operator> = {
  equals: "equals",
  not_equals: "not_equals",
  greater_than: "gt",
  greater_than_or_equals: "gte",
  less_than: "lt",
  less_than_or_equals: "lte",
  contains: "contains",
  does_not_contain: "not_contains",
};

/**
 * The CREEM meter for a Dodo Payments meter and its unit label, or why it is
 * skipped, or why a stored meter can't take it (`fail`).
 */
function mapMeter(
  meter: DodoMeter,
  key: string,
  existing: MeterApiResponseDto | undefined,
  warnings: MigrationIssue[],
):
  | { body: CreateMeterApiRequestDto; unitLabel: string }
  | { skip: MigrationIssue }
  | { fail: MigrationError } {
  const unsupported = (why: string) => ({
    skip: issue(
      "meter_filter_unsupported",
      `${why} A CREEM meter counts one event name, narrowed by flat clauses; set this meter up in CREEM.`,
    ),
  });
  const { aggregation } = meter;
  if (aggregation.type === "last")
    return {
      skip: issue(
        "meter_aggregation_unsupported",
        "The meter bills the last value reported; CREEM meters count, sum or take the maximum. Set this meter up in CREEM.",
      ),
    };
  if (aggregation.type !== "count" && !aggregation.key)
    return {
      skip: issue(
        "meter_aggregation_unsupported",
        `The meter's ${aggregation.type} names no event property to aggregate.`,
      ),
    };
  const clauses = meter.filter?.clauses ?? [];
  if (clauses.some((c) => "clauses" in c)) return unsupported("The filter has nested clauses.");
  const flat = clauses as DodoMeterFilterCondition[];
  const unknown = flat.find((c) => !OPERATORS[c.operator]);
  if (unknown)
    return unsupported(`The filter operator "${unknown.operator}" has no CREEM equivalent.`);
  // CREEM ignores a changed event name: usage would go on counting the stored one.
  if (existing && existing.eventName !== meter.event_name)
    return {
      fail: {
        code: "meter_event_name_changed",
        message: `The Dodo Payments meter counts the event "${meter.event_name}"; the CREEM meter counts "${existing.eventName}", and a meter's event name can't change. Neither the meter nor the products priced on it are written.`,
        status: null,
        hint: `Send the events to CREEM as "${existing.eventName}", or create a CREEM meter for "${meter.event_name}" and move the usage prices to it by hand.`,
      },
    };
  let unitLabel = meter.measurement_unit?.trim();
  if (!unitLabel) {
    unitLabel = meter.name;
    if (!existing)
      warnings.push(
        issue(
          "unit_label_from_name",
          `The meter has no measurement unit, so the CREEM unit label is its name, "${meter.name}". It can't change once the meter exists.`,
        ),
      );
  }
  if (existing && existing.unitLabel !== unitLabel)
    warnings.push(
      issue(
        "unit_label_not_writable",
        `The Dodo Payments unit is "${unitLabel}"; the CREEM meter keeps "${existing.unitLabel}", which can't change.`,
      ),
    );
  const body: CreateMeterApiRequestDto = {
    externalId: key,
    name: meter.name,
    eventName: meter.event_name,
    aggregation: aggregation.type,
  };
  if (aggregation.type !== "count" && aggregation.key) body.aggregationProperty = aggregation.key;
  // A sent filter replaces the stored one, so a stored meter gets it even when empty.
  if (flat.length || existing)
    body.filter = {
      conjunction: meter.filter?.conjunction ?? "and",
      clauses: flat.map((c) => ({
        property: c.key,
        operator: OPERATORS[c.operator],
        value: c.value,
      })),
    };
  if (!existing) body.unitLabel = unitLabel;
  return { body, unitLabel: existing?.unitLabel ?? unitLabel };
}

const INTERVAL_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };
/** Dodo Payments' default and longest subscription length, "20 Year", in months. */
const OPEN_ENDED_MONTHS = 20 * 12;
/** The same 20 years for a length in days or weeks. */
const OPEN_ENDED_DAYS = 20 * 365;

/**
 * Whether a Dodo Payments subscription length is its open-ended default: 20
 * years or more, counted in months for months and years so "240 Month" is.
 */
function openEnded(count: number, interval: string): boolean {
  const unit = interval.toLowerCase();
  if (unit === "year") return count * 12 >= OPEN_ENDED_MONTHS;
  if (unit === "month") return count >= OPEN_ENDED_MONTHS;
  return (INTERVAL_DAYS[unit] ?? 0) * count >= OPEN_ENDED_DAYS;
}

const TAX: Record<string, { category: ProductBody["taxCategory"]; approximate?: boolean }> = {
  saas: { category: "saas" },
  digital_products: { category: "digital-goods-service" },
  e_book: { category: "ebooks" },
  edtech: { category: "digital-goods-service", approximate: true },
  live_tutoring: { category: "digital-goods-service", approximate: true },
};

const bpsOf = (price: DodoPrice) =>
  price.discount_bps ?? (price.discount ? price.discount * 100 : 0);

/** The price part of a product body, or why the product is skipped. */
function mapPrice(
  price: DodoPrice,
  warnings: MigrationIssue[],
): { body: Omit<ProductBody, "externalId" | "name" | "description"> } | { skip: MigrationIssue } {
  const skip = (code: string, message: string) => ({ skip: issue(code, message) });
  const currency = String(price.currency ?? "").toUpperCase();
  if (currency !== "USD" && currency !== "EUR")
    return skip(
      "currency_unsupported",
      `The price is in ${currency}; CREEM prices are in USD or EUR, and the migrator converts no currency.`,
    );
  const recurring = price.type !== "one_time_price";
  const listed = price.type === "usage_based_price" ? price.fixed_price : price.price;
  // Dodo Payments takes the price-level discount off at checkout: CREEM gets the discounted price.
  const bps = bpsOf(price);
  const amount = bps > 0 ? Math.round((listed * (10_000 - bps)) / 10_000) : listed;
  if (bps > 0)
    warnings.push(
      issue(
        "price_discount_applied",
        `Dodo Payments takes ${bps / 100}% off this price at checkout, so the CREEM price is the discounted ${amount} instead of ${listed}${price.type === "usage_based_price" ? " (the fixed price; the usage prices are not discounted)" : ""}.`,
      ),
    );
  const body: Omit<ProductBody, "externalId" | "name" | "description"> = {
    price: amount,
    currency,
    billingType: recurring ? "recurring" : "onetime",
  };
  if (price.type === "one_time_price") {
    if (price.pay_what_you_want) {
      if (amount < 100)
        return skip(
          "pwyw_minimum_below_100",
          `CREEM's pay what you want starts at a minimum of 100; this one is ${amount}. Set the product up in CREEM.`,
        );
      body.payWhatYouWant = true;
      const suggested = price.suggested_price ?? 0;
      if (suggested >= 100 && suggested >= amount) body.suggestedPrice = suggested;
      else if (suggested)
        warnings.push(
          issue(
            "suggested_price_not_migrated",
            `The suggested price, ${suggested}, is below the minimum or below 100, so CREEM gets none.`,
          ),
        );
    }
  } else {
    if (amount === 0)
      return price.type === "usage_based_price"
        ? skip(
            "usage_price_without_base_price",
            "The usage-based price has no fixed price: CREEM refuses a recurring product at price 0, so there's no base price to put the usage on.",
          )
        : skip("free_recurring_unsupported", "CREEM refuses a recurring product at price 0.");
    const period = billing(
      price.payment_frequency_interval.toLowerCase(),
      price.payment_frequency_count,
    );
    if ("skip" in period) return period;
    Object.assign(body, period);
    if (!openEnded(price.subscription_period_count, price.subscription_period_interval))
      return skip(
        "subscription_length_unsupported",
        `Dodo Payments ends the subscription after ${price.subscription_period_count} ${price.subscription_period_interval.toLowerCase()}(s); a CREEM subscription renews until it is canceled, so buyers would go on paying. Set the product up in CREEM.`,
      );
  }
  if (amount !== 0 && amount < 100)
    return skip(
      "price_below_minimum",
      `CREEM prices are 0 or at least 100 (one whole unit); this one is ${amount}.`,
    );
  if (price.type === "recurring_price" && (price.trial_period_days ?? 0) > 0) {
    const days = price.trial_period_days!;
    const paid = price.trial_amount ?? 0;
    if (!paid) body.trialPeriodDays = days;
    else if (paid >= 100 && paid < amount) {
      body.trialPeriodDays = days;
      body.trialPrice = paid;
      if (price.trial_apply_discounts)
        warnings.push(
          issue(
            "trial_discounts_not_migrated",
            "Dodo Payments lets discount codes reduce the trial charge; CREEM's trial price is what the buyer pays.",
          ),
        );
    } else
      // A free trial would give the buyer more than Dodo Payments does: no trial instead.
      warnings.push(
        issue(
          "paid_trial_unsupported",
          `The ${days}-day trial costs ${paid}; a CREEM trial price is at least 100 and below the price (${amount}), so the product gets no trial. Set the trial up in CREEM.`,
        ),
      );
  }
  if (price.purchasing_power_parity)
    warnings.push(
      issue(
        "purchasing_power_parity_not_migrated",
        "Purchasing power parity pricing is not migrated: CREEM charges the same price in every country.",
      ),
    );
  if (price.tax_inclusive === true) body.taxMode = "inclusive";
  else if (price.tax_inclusive === false) body.taxMode = "exclusive";
  return { body };
}

/** The CREEM license-key expiry of a Dodo Payments duration; a week is 7 days. */
function expiryOf(count: number | null | undefined, interval: DodoInterval | null | undefined) {
  if (!count || !interval) return null;
  if (interval === "Week") return { interval: "day" as const, intervalCount: count * 7 };
  return {
    interval: interval.toLowerCase() as "day" | "month" | "year",
    intervalCount: count,
  };
}

function licenseKeyFeature(
  externalId: string,
  description: string,
  config: DodoLicenseKeyConfig,
  warnings: MigrationIssue[],
): Feature {
  if (config.activation_message)
    warnings.push(
      issue(
        "license_key_message_not_migrated",
        "The license key's activation message is not migrated: CREEM license keys have no such message.",
      ),
    );
  if (config.fulfillment_mode === "manual")
    warnings.push(
      issue(
        "license_key_manual_fulfillment",
        "Dodo Payments waits for you to supply each license key; CREEM generates and delivers them on purchase.",
      ),
    );
  return {
    externalId,
    description,
    type: "licenseKey",
    licenseKey: {
      activationLimit: config.activations_limit ?? null,
      expiry: expiryOf(config.duration_count, config.duration_interval),
    },
  };
}

/** How a candidate differs from the product a Dodo Payments product maps to: shown, never matched on. */
function differences(p: ProductEntity, body: ProductBody): string[] {
  const dodo = (value: unknown) => ` (Dodo Payments: ${String(value)})`;
  const list: string[] = [];
  if (p.price !== body.price) list.push(`price ${p.price}${dodo(body.price)}`);
  if (p.currency.toUpperCase() !== body.currency)
    list.push(`currency ${p.currency}${dodo(body.currency)}`);
  if (p.billingType !== body.billingType)
    list.push(`billing type ${p.billingType}${dodo(body.billingType)}`);
  else if (p.billingPeriod !== body.billingPeriod)
    list.push(`billing period ${p.billingPeriod}${dodo(body.billingPeriod)}`);
  if (p.status === "archived") list.push("archived");
  return list;
}

const DISCOUNT_CODE_MAX = 14;
const DISCOUNT_NAME_MAX = 40;

/**
 * The CREEM discount for a Dodo Payments discount, or `undefined` with the
 * skip reason on the item. Both count `subscription_cycles` in billing
 * cycles, so the count carries over as it is. A code CREEM would honour for
 * more buyers, or for more money, than Dodo Payments does is skipped.
 */
function planDiscount(
  d: DodoDiscount,
  key: string,
  now: Date,
  keysOf: Map<string, string>,
  currencyOf: Map<string, string>,
  item: MigrationItem,
): (DiscountBody & { code: string }) | undefined {
  const skip = (code: string, message: string) => {
    item.reason = issue(code, message);
    return undefined;
  };
  if (d.code.length > DISCOUNT_CODE_MAX)
    return skip(
      "discount_code_too_long",
      `CREEM codes have at most ${DISCOUNT_CODE_MAX} characters; ${d.code} has ${d.code.length}. Create it in CREEM with a shorter code.`,
    );
  if (d.expires_at && Date.parse(d.expires_at) <= now.getTime())
    return skip("discount_expired", `The discount expired at ${d.expires_at}.`);
  if (d.starts_at && Date.parse(d.starts_at) > now.getTime())
    return skip(
      "start_date_unsupported",
      `The discount starts at ${d.starts_at}; a CREEM discount is valid once it exists. Run the migration again from then.`,
    );
  if (d.customer_eligibility === "specific")
    return skip(
      "eligibility_unsupported",
      "Only specific customers may redeem the discount in Dodo Payments; a CREEM code works for every buyer. Create it in CREEM if that's intended.",
    );
  const options = d.currency_options ?? [];
  const money = (rows: typeof options, amount: (o: (typeof options)[number]) => number) =>
    rows.map((o) => `${amount(o)} ${o.currency.toUpperCase()}`).join(", ");
  const minimum = options.filter((o) => o.minimum_subtotal > 0);
  const capped =
    d.type === "percentage" ? options.filter((o) => o.max_amount_possible != null) : [];
  const restrictions = [
    d.customer_eligibility === "first_time" ? "first-time customers" : "",
    d.customer_eligibility === "existing" ? "existing customers" : "",
    minimum.length ? `orders of at least ${money(minimum, (o) => o.minimum_subtotal)}` : "",
    capped.length ? `at most ${money(capped, (o) => o.max_amount_possible!)} off` : "",
  ].filter(Boolean);
  if (restrictions.length)
    return skip(
      "restrictions_unsupported",
      `Dodo Payments limits the code to ${restrictions.join(" and ")}; CREEM discounts have no such limit, so it isn't migrated rather than migrated looser. Create it in CREEM if that's intended.`,
    );
  if (d.type === "percentage" && !(d.amount >= 100 && d.amount <= 10_000))
    return skip(
      "discount_amount_unsupported",
      `CREEM percentage discounts are 1 to 100%; this one is ${d.amount / 100}%.`,
    );
  // The limit is for the code's lifetime and CREEM counts from zero: only what's left carries over.
  const remaining = d.usage_limit == null ? undefined : d.usage_limit - d.times_used;
  if (remaining !== undefined && remaining <= 0)
    return skip("discount_used_up", `All ${d.usage_limit} redemptions are used in Dodo Payments.`);
  let applies = [...keysOf.values()];
  const restricted = d.restricted_to ?? [];
  if (restricted.length) {
    applies = restricted.flatMap((id) => (keysOf.has(id) ? [keysOf.get(id)!] : []));
    const addons = restricted.filter((id) => id.startsWith("adn_"));
    const missing = restricted.filter((id) => !keysOf.has(id) && !id.startsWith("adn_"));
    if (addons.length && applies.length)
      item.warnings.push(
        issue(
          "discount_addons_not_migrated",
          `The discount also applies to add-ons, which are not migrated: ${addons.join(", ")}.`,
        ),
      );
    if (missing.length && applies.length)
      item.warnings.push(
        issue(
          "discount_products_partially_migrated",
          `The discount applies only to the migrated products; not migrated: ${missing.join(", ")}.`,
        ),
      );
  }
  if (!applies.length)
    return skip("discount_products_not_migrated", "None of the discount's products is migrated.");
  const body: DiscountBody & { code: string } = {
    externalId: key,
    name: (d.name?.trim() || d.code).slice(0, DISCOUNT_NAME_MAX).trimEnd(),
    code: d.code,
    type: d.type === "flat" ? "fixed" : "percentage",
    duration: "forever",
  };
  if ((d.name?.trim() || d.code).length > DISCOUNT_NAME_MAX)
    item.warnings.push(
      issue(
        "discount_name_truncated",
        `CREEM discount names have at most ${DISCOUNT_NAME_MAX} characters; the name becomes "${body.name}".`,
      ),
    );
  if (d.type === "percentage") body.percentage = d.amount / 100;
  else {
    // Dodo Payments deducts the row of the currency the buyer pays in, and
    // CREEM converts no amount: the code keeps the products in its currency.
    // The row is the USD or EUR one that covers the most of them, the default
    // row first, then USD.
    const supported = options.filter(
      (o) => ["USD", "EUR"].includes(o.currency.toUpperCase()) && (o.max_amount_possible ?? 0) > 0,
    );
    const covered = (o: (typeof options)[number]) =>
      applies.filter((k) => currencyOf.get(k) === o.currency.toUpperCase()).length;
    const row = supported
      .map((o) => ({ o, n: covered(o) }))
      .sort(
        (a, b) =>
          b.n - a.n ||
          Number(b.o.is_default) - Number(a.o.is_default) ||
          Number(b.o.currency.toUpperCase() === "USD") -
            Number(a.o.currency.toUpperCase() === "USD"),
      )[0]?.o;
    if (!row)
      return skip(
        "currency_unsupported",
        options.length
          ? `The flat discount deducts ${options.map((o) => o.currency.toUpperCase()).join(", ")} amounts; CREEM's are in USD or EUR.`
          : "Dodo Payments returns no deduction amount for the flat discount, so the migrator can't tell how much it takes off.",
      );
    body.amount = row.max_amount_possible!;
    body.currency = row.currency.toUpperCase() as DiscountBody["currency"];
    const other = applies.filter((k) => currencyOf.get(k) !== body.currency);
    applies = applies.filter((k) => currencyOf.get(k) === body.currency);
    const message = `CREEM's fixed discount takes ${body.amount} ${body.currency} off and converts no currency, so it doesn't apply to the products in another currency: ${other.join(", ")}.`;
    if (!applies.length) return skip("discount_currency_mismatch", message);
    if (other.length) item.warnings.push(issue("discount_currency_mismatch", message));
  }
  if (!restricted.length)
    item.warnings.push(
      issue(
        "applies_to_migrated_products",
        `Dodo Payments applies the discount to every product, also to later ones; in CREEM it applies to the ${applies.length} migrated products. Add new products to it in CREEM.`,
      ),
    );
  const cycles = d.subscription_cycles;
  if (cycles != null && cycles > 0) {
    body.duration = cycles === 1 ? "once" : "repeating";
    if (cycles > 1) body.durationInMonths = cycles;
  }
  if (body.duration === "forever" && body.percentage === 100) {
    // CREEM refuses a 100% discount forever and asks for its longest repeating one.
    body.duration = "repeating";
    body.durationInMonths = FULL_DISCOUNT_CYCLES;
    item.warnings.push(
      issue(
        "discount_forever_repeating",
        `CREEM has no 100% discount forever; it becomes repeating for ${FULL_DISCOUNT_CYCLES} billing cycles, as CREEM advises.`,
      ),
    );
  }
  if (remaining !== undefined) body.maxRedemptions = remaining;
  if (d.expires_at) body.expiryDate = new Date(d.expires_at);
  if (d.per_customer_usage_limit)
    item.warnings.push(
      issue(
        "per_customer_limit_not_migrated",
        `Dodo Payments limits the code to ${d.per_customer_usage_limit} redemption(s) per customer; CREEM has no such limit.`,
      ),
    );
  if (d.preserve_on_plan_change)
    item.warnings.push(
      issue(
        "plan_change_not_migrated",
        "Dodo Payments keeps the discount when a subscriber changes plans; CREEM's plan-change rules apply instead.",
      ),
    );
  body.appliesToProductExternalIds = applies;
  return body;
}

/** A migrated product's billing period in days, to order a product group. */
function periodDays(b: ProductBody): number {
  if (b.billingPeriod === "custom")
    return INTERVAL_DAYS[b.recurringInterval ?? "month"] * (b.recurringIntervalCount ?? 1);
  return (
    {
      "every-day": 1,
      "every-month": 30,
      "every-three-months": 90,
      "every-six-months": 180,
      "every-year": 365,
    }[b.billingPeriod as string] ?? 0
  );
}

const ENTITLEMENT_NAMES: Record<string, string> = {
  discord: "Discord",
  telegram: "Telegram",
  github: "GitHub",
  figma: "Figma",
  framer: "Framer",
  notion: "Notion",
  feature_flag: "feature flag",
};

/**
 * Maps a Dodo Payments catalog onto a CREEM store: the requests that make the
 * store match it, and the report of every item. Pure: it reads nothing and
 * writes nothing.
 *
 * Every request carries the whole mapped object; a stored object gets it as a
 * keyed upsert, which changes only what differs, and CREEM's dry run says
 * which fields that is (`changes`) or that it is `unchanged`.
 */
export function fromDodo(
  objects: DodoObjects,
  creemCatalog: CreemCatalog,
  options: FromDodoOptions = {},
): MigrationPlan {
  const now = options.now ?? new Date();
  const adoption = adoptionMatcher(options.adoption ?? {});
  const byKey = <T extends { externalId: string | null }>(list: T[]) =>
    new Map(list.filter((o) => o.externalId).map((o) => [o.externalId as string, o]));
  const metersByKey = byKey<MeterApiResponseDto>(creemCatalog.meters ?? []);
  const productsByKey = byKey<ProductEntity>(creemCatalog.products);
  const groupsByKey = byKey<ProductGroupEntity>(creemCatalog.productGroups);
  const requests: MigrationRequest[] = [];
  const meterItems: MigrationItem[] = [];
  const productItems: MigrationItem[] = [];
  const groupItems: MigrationItem[] = [];
  const discountItems: MigrationItem[] = [];
  const fileItems = new Map<string, MigrationItem>();
  const uploads: MigrationRequest[] = [];
  const archived = new Set(objects.archived);

  /** The CREEM files of the whole store by name and SHA-256, reused instead of uploaded again. */
  const fileKey = (name: string, sha256: string | null | undefined) =>
    sha256 ? `${name}\0${sha256}` : undefined;
  const creemFiles = new Map<string, string>();
  for (const p of creemCatalog.products)
    for (const f of p.features ?? [])
      for (const stored of f.type === "file" ? (f.file?.files ?? []) : []) {
        const key = fileKey(stored.fileName, stored.sha256);
        if (key && !creemFiles.has(key)) creemFiles.set(key, stored.id);
      }
  /**
   * The file feature of a digital-files payload. A file the stored feature
   * holds (same name and SHA-256) is kept, one another product holds is
   * reused; any other is uploaded from its download in the real run, once.
   */
  const fileFeature = (
    externalId: string,
    description: string,
    payload: DodoDigitalFiles,
    files: DodoDigitalFiles["files"],
    product: DodoProduct,
    existing: ProductEntity | undefined,
    warnings: MigrationIssue[],
  ): Feature | undefined => {
    if (payload.external_url || payload.instructions)
      warnings.push(
        issue(
          "delivery_details_not_migrated",
          `The ${[payload.external_url ? "external URL" : "", payload.instructions ? "delivery instructions" : ""].filter(Boolean).join(" and ")} of "${description}" ${payload.external_url && payload.instructions ? "are" : "is"} not migrated: a CREEM file feature delivers files only. Add ${payload.external_url && payload.instructions ? "them" : "it"} to the product description or a custom feature in CREEM.`,
        ),
      );
    const stored = existing?.features?.find(
      (f) => f.type === "file" && f.externalId === externalId,
    );
    const storedFiles = stored?.file?.files ?? [];
    const kept = new Set<string>();
    const ids: { id: string }[] = [];
    for (const file of files) {
      const key = dodoKey(file.file_id);
      const fileItem =
        fileItems.get(key) ??
        newItem({
          kind: "file",
          key,
          name: file.filename,
          source: { type: "file", id: file.file_id, product_id: product.product_id },
          action: "skip",
        });
      fileItems.set(key, fileItem);
      const digest = objects.fileDigests[file.file_id];
      const sha256 = digest?.sha256;
      const same = storedFiles.find((f) => f.fileName === file.filename && f.sha256 === sha256);
      const reused = same?.id ?? creemFiles.get(fileKey(file.filename, sha256) ?? "");
      if (reused) {
        if (same) kept.add(same.id);
        ids.push({ id: reused });
        if (fileItem.action === "skip")
          Object.assign(fileItem, { action: "unchanged", creem_id: reused, reason: null });
        continue;
      }
      if (!digest) {
        const failure = objects.fileFailures[file.file_id];
        fileItem.reason = issue(
          "file_not_available",
          failure
            ? `The file couldn't be downloaded from Dodo Payments (${failure}); run the migration again.`
            : "Dodo Payments returned no download for the file.",
        );
        continue;
      }
      ids.push({ id: `${UPLOAD_PREFIX}${key}` });
      if (fileItem.status === "pending") continue;
      Object.assign(fileItem, { action: "create", status: "pending", reason: null });
      uploads.push({
        type: "upload_file",
        key,
        lsFileId: file.file_id,
        request: {
          purpose: "product_file",
          filename: file.filename,
          contentType: digest.contentType,
          size: digest.size,
          sha256: digest.sha256,
        },
      });
    }
    // A stored file Dodo Payments no longer lists stays, so past buyers keep their download.
    for (const f of storedFiles)
      if (!kept.has(f.id)) {
        ids.push({ id: f.id });
        warnings.push(
          issue(
            "file_kept",
            `CREEM file ${f.id} (${f.fileName}) isn't one of the product's Dodo Payments files; it stays in the feature. Remove it in CREEM if buyers shouldn't get it.`,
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
  };

  // ---- meters: the ones the usage-based prices name
  const meterLabels = new Map<string, string>();
  const failedMeters = new Set<string>();
  for (const meter of objects.meters) {
    const key = dodoKey(meter.id);
    const item = newItem({
      kind: "meter",
      key,
      name: meter.name,
      source: { type: "meter", id: meter.id },
      action: "skip",
    });
    meterItems.push(item);
    const existing = metersByKey.get(key);
    if (existing) item.creem_id = existing.id;
    const mapped = mapMeter(meter, key, existing, item.warnings);
    if ("skip" in mapped) {
      item.reason = mapped.skip;
      continue;
    }
    if ("fail" in mapped) {
      Object.assign(item, { action: "update", status: "failed", error: mapped.fail });
      failedMeters.add(meter.id);
      continue;
    }
    meterLabels.set(meter.id, mapped.unitLabel);
    item.action = existing ? "update" : "create";
    item.status = "pending";
    requests.push({
      type: "upsert_meter",
      key,
      request: { createMeterApiRequestDto: mapped.body },
    });
  }

  // ---- products: one per Dodo Payments product
  const planned = new Map<string, ProductBody>();
  const productOf = new Map<string, DodoProduct>();
  const periodChanges = new Set<string>();
  const collectionIds = new Set(objects.collections.map((c) => c.id));
  for (const product of objects.products) {
    const key = dodoKey(product.product_id);
    const name = product.name?.trim() || product.product_id;
    const item = newItem({
      kind: "product",
      key,
      name,
      source: { type: "product", id: product.product_id },
      action: "skip",
    });
    productItems.push(item);
    const isArchived = archived.has(product.product_id);
    if (isArchived && !options.includeArchived) {
      item.reason = issue(
        "archived",
        "The product is archived in Dodo Payments (--include-archived writes it archived).",
      );
      continue;
    }
    if (!product.price) {
      item.reason = issue("price_missing", "Dodo Payments returned no price for the product.");
      continue;
    }
    const priced = mapPrice(product.price, item.warnings);
    if ("skip" in priced) {
      item.reason = priced.skip;
      continue;
    }
    if (!product.name?.trim())
      item.warnings.push(
        issue("name_missing", `The product has no name, so the CREEM name is its id, ${name}.`),
      );
    const body: ProductBody = {
      externalId: key,
      name,
      description: product.description?.trim() || name,
      ...priced.body,
    };
    const tax = TAX[product.tax_category] ?? {
      category: "digital-goods-service",
      approximate: true,
    };
    body.taxCategory = tax.category;
    if (tax.category === "ebooks" && body.billingType === "recurring") {
      body.taxCategory = "digital-goods-service";
      item.warnings.push(
        issue(
          "tax_category_changed",
          "CREEM's ebooks tax category is one-time only; the subscription gets digital-goods-service.",
        ),
      );
    } else if (tax.approximate)
      item.warnings.push(
        issue(
          "tax_category_changed",
          `CREEM has no ${product.tax_category} tax category; the product gets ${tax.category}. Check it in CREEM.`,
        ),
      );

    // Usage-based prices: each meter becomes a postpaid CREEM usage price.
    const metered = product.price.type === "usage_based_price" ? (product.price.meters ?? []) : [];
    const failedMeter = metered.find((m) => failedMeters.has(m.meter_id));
    if (failedMeter) {
      const stored = productsByKey.get(key);
      Object.assign(item, {
        action: stored ? "update" : "create",
        status: "failed",
        creem_id: stored?.id ?? null,
        error: {
          code: "dependency_failed",
          message: `Its meter ${failedMeter.meter_id} can't be written (see the meter), so the product was not written.`,
          status: null,
          hint: "Resolve the meter, then run the migration again.",
        },
      });
      continue;
    }
    const credit = metered.find((m) => m.credit_entitlement_id);
    if (credit) {
      item.reason = issue(
        "credit_billing_unsupported",
        `The usage on meter ${credit.meter_id} is paid from credits; CREEM usage prices bill money, so buyers would pay differently. Set the product up in CREEM.`,
      );
      continue;
    }
    const missingMeter = metered.find((m) => !meterLabels.has(m.meter_id));
    if (missingMeter) {
      item.reason = issue(
        "meter_not_migrated",
        `The usage price is on meter ${missingMeter.meter_id}, which isn't migrated; without it buyers would pay less.`,
      );
      continue;
    }
    const unpriced = metered.find((m) => !(Number(m.price_per_unit) > 0));
    if (unpriced) {
      item.reason = issue(
        "usage_price_missing",
        `Dodo Payments returned no price per unit for meter ${unpriced.meter_id}.`,
      );
      continue;
    }
    if (metered.length) {
      body.usagePrices = metered.map(
        (m): UsagePrice => ({
          meterExternalId: dodoKey(m.meter_id),
          unitPrice: Number(m.price_per_unit),
          ...(m.free_threshold ? { freeAllowance: m.free_threshold } : {}),
          settlementMode: "postpaid",
        }),
      );
      if (product.price.type === "usage_based_price" && product.price.usage_threshold_amount)
        item.warnings.push(
          issue(
            "usage_threshold_not_migrated",
            `Dodo Payments charges the usage early once it reaches ${product.price.usage_threshold_amount}; CREEM bills it at renewal.`,
          ),
        );
    }
    if (isArchived) body.status = "archived";
    if (product.image)
      item.warnings.push(
        issue("image_not_migrated", "The product image is not migrated; add it in CREEM."),
      );
    if (product.pricing_mode)
      item.warnings.push(
        issue(
          "localized_prices_not_migrated",
          `The localized prices (${product.pricing_mode.replace("_", " ")}) are not migrated: CREEM charges the base price, ${body.price} ${body.currency}.`,
        ),
      );
    if (product.addons?.length)
      item.warnings.push(
        issue(
          "addons_not_migrated",
          `The ${product.addons.length} add-on(s) are not migrated: CREEM has no add-ons. Sell them as products of their own.`,
        ),
      );
    if (product.credit_entitlements?.length)
      item.warnings.push(
        issue(
          "credit_entitlements_not_migrated",
          "The credit entitlements are not migrated; set up credits in CREEM.",
        ),
      );
    if (product.receipt_note)
      item.warnings.push(
        issue(
          "receipt_note_not_migrated",
          "The receipt note is not migrated; CREEM receipts have none.",
        ),
      );
    if (
      product.product_collection_id &&
      objects.collections.length &&
      !collectionIds.has(product.product_collection_id)
    )
      item.warnings.push(
        issue(
          "product_collection_not_found",
          `The product's collection ${product.product_collection_id} isn't listed (archived?), so it gets no CREEM product group.`,
        ),
      );

    const found = adoption.match(
      "product",
      key,
      productsByKey,
      creemCatalog.products,
      creemCatalog.products
        .filter((p) => sameName(p.name, name))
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

    // Entitlements: license keys and files; the deprecated product fields when no entitlement has them.
    const features: Feature[] = [];
    const entitlements = product.entitlements ?? [];
    const licenses = entitlements.filter((e) => e.integration_type === "license_key");
    for (const e of licenses)
      features.push(
        licenseKeyFeature(
          dodoKey(e.id),
          e.description?.trim() || e.name,
          e.integration_config as DodoLicenseKeyConfig,
          item.warnings,
        ),
      );
    if (!licenses.length && product.license_key_enabled)
      features.push(
        licenseKeyFeature(
          `${key}:license_key`,
          "License key",
          {
            activations_limit: product.license_key_activations_limit,
            duration_count: product.license_key_duration?.count,
            duration_interval: product.license_key_duration?.interval,
            activation_message: product.license_key_activation_message,
          },
          item.warnings,
        ),
      );
    const delivered = new Set<string>();
    for (const e of entitlements) {
      if (e.integration_type !== "digital_files") {
        if (e.integration_type !== "license_key")
          item.warnings.push(
            issue(
              "entitlement_unsupported",
              `The ${ENTITLEMENT_NAMES[e.integration_type] ?? e.integration_type} entitlement "${e.name}" is not migrated: CREEM has no equivalent. Set it up outside CREEM.`,
            ),
          );
        continue;
      }
      const payload = e.integration_config.digital_files as DodoDigitalFiles | undefined;
      if (!payload) continue;
      for (const f of payload.files) delivered.add(f.file_id);
      const feature = fileFeature(
        dodoKey(e.id),
        e.description?.trim() || e.name,
        payload,
        payload.files,
        product,
        existing,
        item.warnings,
      );
      if (feature) features.push(feature);
    }
    const legacy = product.digital_product_delivery;
    if (legacy) {
      // The delivery repeats an entitlement's files: only the others are its own.
      const own = legacy.files.filter((f) => !delivered.has(f.file_id));
      const repeated = digitalFilesOf(product).some(
        (p) =>
          p !== legacy &&
          (p.external_url ?? null) === (legacy.external_url ?? null) &&
          (p.instructions ?? null) === (legacy.instructions ?? null),
      );
      if (own.length || (!repeated && (legacy.external_url || legacy.instructions))) {
        const feature = fileFeature(
          `${key}:files`,
          "Downloads",
          repeated ? { files: own } : legacy,
          own,
          product,
          existing,
          item.warnings,
        );
        if (feature) features.push(feature);
      }
    }
    if (features.length) {
      // `features` replaces the stored features of each type it names: the
      // merchant's other features of those types are sent back as they are.
      const types = new Set(features.map((f) => f.type));
      const keys = new Set(features.map((f) => f.externalId));
      for (const stored of existing?.features ?? []) {
        if (!types.has(stored.type as Feature["type"]) || keys.has(stored.externalId ?? undefined))
          continue;
        const kept = keepFeature(stored);
        if (!kept) continue;
        features.push(kept);
        if (!stored.externalId)
          item.warnings.push(
            issue(
              "feature_kept",
              `CREEM feature ${stored.id} (${stored.type}) has no key, so it stays next to the migrated one. Remove it in CREEM if it's the same.`,
            ),
          );
      }
      body.features = features;
      item.features = features.flatMap((f) => (f.externalId ? [f.externalId] : []));
    }
    if (existing && body.usagePrices) {
      // `usage_prices` is the complete set: the merchant's own are sent back.
      const ours = new Set(body.usagePrices.map((u) => metersByKey.get(u.meterExternalId!)?.id));
      for (const u of existing.usagePrices ?? [])
        if (!ours.has(u.meterId)) body.usagePrices.push({ ...u, cap: u.cap ?? null });
    }
    if (existing?.payWhatYouWant && !body.payWhatYouWant && body.billingType === "onetime")
      body.payWhatYouWant = false;
    // A free trial takes 0, the upsert's way to clear a stored trial price.
    if (existing?.trialPrice && !body.trialPrice && body.billingType === "recurring")
      body.trialPrice = 0;
    if (existing && existing.taxCategory !== body.taxCategory)
      item.warnings.push(
        issue(
          "tax_category_not_updatable",
          `The tax category is ${existing.taxCategory} in CREEM and ${body.taxCategory} from Dodo Payments; the API cannot change it, so change it in the dashboard.`,
        ),
      );
    if (existing?.status === "archived" && !isArchived)
      item.warnings.push(
        issue("creem_product_archived", "The CREEM product is archived; it stays archived."),
      );
    planned.set(key, body);
    productOf.set(key, product);
    item.status = "pending";
    if (!existing) {
      item.action = "create";
      requests.push({ type: "upsert_product", key, request: { createProductRequestEntity: body } });
      continue;
    }
    if (billingPeriodKey(existing) !== billingPeriodKey(body)) periodChanges.add(key);
    item.creem_id = existing.id;
    item.action = "update";
    const { externalId: _key, ...update } = body;
    // Only a PATCH by id can adopt, or clear a trial (the upsert takes no `null`).
    const clearsTrial = Boolean(existing.trialPeriodDays) && !body.trialPeriodDays;
    if (item.adopted_from || clearsTrial)
      requests.push({
        type: item.adopted_from ? "adopt_product" : "update_product",
        key,
        request: {
          id: existing.id,
          updateProductRequestEntity: {
            ...(item.adopted_from ? { externalId: key } : {}),
            ...update,
            ...(clearsTrial ? { trialPeriodDays: null } : {}),
          },
        },
      });
    else
      requests.push({ type: "upsert_product", key, request: { createProductRequestEntity: body } });
  }

  // ---- product groups: a collection's migrated recurring products
  for (const collection of objects.collections) {
    const members = [...planned]
      .filter(
        ([key, b]) =>
          b.billingType === "recurring" &&
          productOf.get(key)?.product_collection_id === collection.id,
      )
      .sort(([, a], [, b]) => periodDays(a) - periodDays(b) || a.price! - b.price!)
      .map(([key]) => key);
    if (members.length < 2) continue;
    groupItems.push(groupRequest(collection, members));
  }
  function groupRequest(collection: DodoCollection, members: string[]): MigrationItem {
    const key = dodoKey(collection.id);
    const existing = groupsByKey.get(key);
    // `products` is the complete ordered list: the merchant's other members stay after these.
    const keys = new Set(members);
    const others = (existing?.products ?? []).filter(
      (p) => !p.externalId || !keys.has(p.externalId),
    );
    requests.push({
      type: "upsert_product_group",
      key,
      request: {
        createProductGroupRequestEntity: {
          externalId: key,
          ...(existing ? {} : { name: collection.name }),
          products: [
            ...members.map((externalId) => ({ externalId })),
            ...others.map((p) => ({ id: p.id })),
          ],
        },
      },
    });
    return newItem({
      kind: "product_group",
      key,
      name: collection.name,
      source: { type: "product_collection", id: collection.id },
      action: existing ? "update" : "create",
      status: "pending",
      creem_id: existing?.id ?? null,
      members,
    });
  }

  // ---- discounts
  const discountsByKey = byKey<DiscountEntity>(creemCatalog.discounts);
  /** The CREEM key of each migrated product, by Dodo Payments id. */
  const keysOf = new Map(
    productItems.filter((i) => i.action !== "skip").map((i) => [i.source.id, i.key] as const),
  );
  const keyOfProductId = new Map([
    ...creemCatalog.products
      .filter((p) => p.externalId)
      .map((p) => [p.id, p.externalId as string] as const),
    ...productItems
      .filter((i) => i.adopted_from && i.action !== "skip")
      .map((i) => [i.adopted_from as string, i.key] as const),
  ]);
  const productById = new Map(creemCatalog.products.map((p) => [p.id, p] as const));
  const plannedKeys = new Set(keysOf.values());
  /** The price currency of each Dodo Payments product, by CREEM key. */
  const currencyOf = new Map(
    objects.products.map(
      (p) => [dodoKey(p.product_id), String(p.price?.currency ?? "").toUpperCase()] as const,
    ),
  );
  for (const discount of objects.discounts) {
    const key = dodoKey(discount.discount_id);
    const item = newItem({
      kind: "discount",
      key,
      name: discount.code,
      source: { type: "discount", id: discount.discount_id },
      action: "skip",
    });
    discountItems.push(item);
    item.creem_id = discountsByKey.get(key)?.id ?? null;
    const body = planDiscount(discount, key, now, keysOf, currencyOf, item);
    if (!body) continue;
    const found = adoption.match(
      "discount",
      key,
      discountsByKey,
      creemCatalog.discounts,
      creemCatalog.discounts.filter((d) => d.code.toUpperCase() === body.code.toUpperCase()),
      (d) =>
        [
          d.name !== body.name ? `name "${d.name}" (Dodo Payments: "${body.name}")` : "",
          d.type !== body.type ? `type ${d.type} (Dodo Payments: ${body.type})` : "",
          d.duration !== body.duration
            ? `duration ${d.duration} (Dodo Payments: ${body.duration})`
            : "",
        ].filter(Boolean),
      item,
    );
    if (found.rejected || found.pending) {
      item.creem_id = found.pending?.length === 1 ? found.pending[0].id : null;
      item.reason = found.rejected ?? adoption.unconfirmed("discount", key, found.pending!);
      continue;
    }
    const existing = found.existing;
    if (!existing) {
      const taken = creemCatalog.discounts.find(
        (d) => d.code.toUpperCase() === body.code.toUpperCase(),
      );
      if (taken) {
        item.creem_id = taken.id;
        item.reason = issue(
          "code_taken",
          `CREEM discount ${taken.id} already uses the code ${body.code}.`,
        );
        continue;
      }
      item.action = "create";
      item.status = "pending";
      requests.push({
        type: "upsert_discount",
        key,
        request: { createDiscountRequestEntity: body },
      });
      continue;
    }
    // The stored products stay; the migrated ones it lacks are added by key.
    const stored = existing.appliesToProducts ?? [];
    const kept = storedProductsKept(
      "Dodo Payments",
      stored,
      {
        cycles: body.durationInMonths,
        wanted: new Set(body.appliesToProductExternalIds ?? []),
        narrowed: new Set(),
      },
      {
        // Only a Dodo Payments product id marks a product the migrator wrote.
        keyOf: (id) => {
          const k = keyOfProductId.get(id);
          return k && DODO_PRODUCT_KEY.test(k) ? k : undefined;
        },
        plannedKeys,
        periodOf: () => undefined,
        productById,
      },
      item.warnings,
    );
    const storedKeys = new Set(kept.map((id) => keyOfProductId.get(id)));
    const missing = (body.appliesToProductExternalIds ?? []).filter((k) => !storedKeys.has(k));
    const periodChanged =
      existing.duration === "repeating" &&
      stored.some((id) => periodChanges.has(keyOfProductId.get(id) ?? ""));
    const { externalId: _key, appliesToProductExternalIds: _keys, ...update } = body;
    const changes: UpdateDiscountRequest["updateDiscountRequestEntity"] = { ...update };
    if (missing.length || kept.length < stored.length || periodChanged) {
      changes.appliesToProducts = kept;
      if (missing.length) changes.appliesToProductExternalIds = missing;
    }
    // Clearing a limit or an end date takes `null`, which only a PATCH by id sends.
    if (existing.maxRedemptions != null && body.maxRedemptions === undefined)
      changes.maxRedemptions = null;
    if (existing.expiryDate && !body.expiryDate) changes.expiryDate = null;
    item.creem_id = existing.id;
    item.action = "update";
    item.status = "pending";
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

  adoption.finish();
  const items = [
    ...meterItems,
    ...productItems,
    ...groupItems,
    ...fileItems.values(),
    ...discountItems,
  ];
  const storeId = objects.business.business_id || objects.products[0]?.business_id || "";
  const report: MigrationReport = {
    schema: MIGRATION_REPORT_SCHEMA,
    version: MIGRATION_REPORT_VERSION,
    source: {
      provider: "dodo",
      store_id: storeId,
      store_name: objects.business.business_name?.trim() || storeId,
      currency: null,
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
  const meters = requests.filter((r) => r.type === "upsert_meter");
  // A product whose billing period changes leaves every stored repeating discount first.
  return guardPeriodChanges(
    {
      requests: [...meters, ...uploads, ...requests.filter((r) => r.type !== "upsert_meter")],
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
