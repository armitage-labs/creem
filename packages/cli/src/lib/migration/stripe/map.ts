import type Stripe from "stripe";
import type {
  CreateMeterApiRequestDto,
  DiscountEntity,
  MeterApiResponseDto,
  ProductEntity,
  ProductGroupEntity,
} from "creem/models/components";
import type {
  CreateDiscountRequest,
  CreateProductGroupRequest,
  CreateProductRequest,
  UpdateDiscountRequest,
  UpdateMeterRequest,
} from "creem/models/operations";
import { billing, FULL_DISCOUNT_CYCLES, trialDays } from "../billing";
import type { CreemCatalog } from "../catalog";
import { billingPeriodKey, guardPeriodChanges } from "../period-guard";
import { adoptionMatcher, clearsField, issue, sameName, type MigrationPlan } from "../plan";
import type { MigrationRequest } from "../plan";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  newItem,
  summarize,
  type MigrationIssue,
  type MigrationItem,
  type MigrationReport,
} from "../report";
import type { StripeObjects } from "./source";

type ProductBody = CreateProductRequest["createProductRequestEntity"];
type MeterUpdate = UpdateMeterRequest["updateMeterApiRequestDto"];
type GroupBody = CreateProductGroupRequest["createProductGroupRequestEntity"];
type DiscountBody = CreateDiscountRequest["createDiscountRequestEntity"] &
  Required<
    Pick<CreateDiscountRequest["createDiscountRequestEntity"], "name" | "type" | "duration">
  >;
type DiscountUpdate = UpdateDiscountRequest["updateDiscountRequestEntity"];

export interface FromStripeOptions {
  /** Answers to adoption proposals by id (`adopt:<key>`): a Creem id, or `new`. */
  adoption?: Record<string, string>;
  /** Write inactive Stripe prices and products as archived Creem products. */
  includeArchived?: boolean;
  /** Expired promotion codes and coupons are skipped relative to this time (default: now). */
  now?: Date;
}

/** What Creem takes as an `external_id`. */
export const CREEM_KEY = /^[A-Za-z0-9_.:-]{1,255}$/;

/**
 * A price's key: its lookup key when Creem takes it as a key, else its id.
 * Never a slug of a name, which would change with a rename.
 */
export const priceKey = (price: Stripe.Price): string =>
  price.lookup_key && CREEM_KEY.test(price.lookup_key) ? price.lookup_key : price.id;

const NOT_MIGRATED: [string, string, string][] = [
  ["customers", "out_of_scope", "Customers are not migrated: the migrator reads no customers."],
  [
    "subscriptions",
    "out_of_scope",
    "Subscriptions are not migrated; move subscribers as the guide describes.",
  ],
  [
    "meter_events",
    "out_of_scope",
    "Usage already recorded on Stripe meters is not migrated; send new usage events to Creem.",
  ],
  [
    "redemptions",
    "out_of_scope",
    "Redemption history is not migrated: Creem counts redemptions from zero, so a limit carries over only the redemptions left in Stripe.",
  ],
];

const INTERVAL_NAMES: Record<string, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  year: "Yearly",
};
function intervalName(price: Stripe.Price): string {
  const r = price.recurring;
  if (!r) return "One-time";
  if (r.interval_count === 1) return INTERVAL_NAMES[r.interval];
  return `Every ${r.interval_count} ${r.interval}s`;
}

const productIdOf = (price: Stripe.Price) =>
  typeof price.product === "string" ? price.product : price.product.id;
const couponIdOf = (code: Stripe.PromotionCode) => {
  const coupon = code.promotion.coupon;
  return typeof coupon === "string" ? coupon : (coupon?.id ?? "");
};

/** Why a price is not migrated, before its amount and period are looked at. */
function unsupported(price: Stripe.Price): MigrationIssue | undefined {
  const r = price.recurring;
  if (r?.usage_type === "metered")
    return r.meter
      ? issue(
          "usage_price_without_base_price",
          `The price bills usage on meter ${r.meter} in arrears. Creem refuses a recurring product at price 0, so it has no base price to bill the usage on; the meter itself is migrated. Add a usage price on it to a Creem product.`,
        )
      : issue(
          "legacy_metered_usage",
          "The price bills legacy usage records, not a Billing Meter; Creem meters count usage events. Move it to a Billing Meter in Stripe, or set it up in Creem.",
        );
  if (price.billing_scheme === "tiered")
    return issue("tiered_pricing", "Tiered prices are not migrated: Creem has no tiered prices.");
  if (price.transform_quantity)
    return issue(
      "transform_quantity",
      `The price bills per package of ${price.transform_quantity.divide_by} units (transform_quantity); Creem bills per unit.`,
    );
  const currency = price.currency.toUpperCase();
  if (currency !== "USD" && currency !== "EUR") {
    const options = Object.entries(price.currency_options ?? {})
      .filter(([c, o]) => (c === "usd" || c === "eur") && o.unit_amount != null)
      .map(([c, o]) => `${c.toUpperCase()} ${o.unit_amount}`);
    return issue(
      "currency_unsupported",
      `The price is in ${currency}; Creem prices are in USD or EUR, and the migrator converts no currency.` +
        (options.length
          ? ` Its currency options name ${options.join(" and ")}: set the product up in Creem at one of them.`
          : ""),
    );
  }
  return undefined;
}

/** The price fields of a product body, or why the price is skipped. */
function mapPrice(
  price: Stripe.Price,
  warnings: MigrationIssue[],
): { body: Omit<ProductBody, "externalId" | "name" | "description"> } | { skip: MigrationIssue } {
  const skip = (code: string, message: string) => ({ skip: issue(code, message) });
  const currency = price.currency.toUpperCase() as "USD" | "EUR";
  const r = price.recurring;
  const body: Omit<ProductBody, "externalId" | "name" | "description"> = {
    price: 0,
    currency,
    billingType: r ? "recurring" : "onetime",
  };
  const custom = price.custom_unit_amount;
  if (custom) {
    const minimum = custom.minimum ?? 0;
    if (minimum < 100)
      return skip(
        "pwyw_minimum_below_100",
        `Creem's pay what you want starts at a minimum of 100; this one is ${custom.minimum ?? "not set"}. Set the product up in Creem.`,
      );
    body.price = minimum;
    body.payWhatYouWant = true;
    if (custom.preset != null && custom.preset >= minimum) body.suggestedPrice = custom.preset;
    if (custom.maximum != null)
      warnings.push(
        issue(
          "pwyw_maximum_dropped",
          `Creem's pay what you want has no maximum; Stripe's ${custom.maximum} is dropped.`,
        ),
      );
  } else if (price.unit_amount == null)
    return skip(
      "decimal_amount_unsupported",
      `The price is ${price.unit_amount_decimal} cents; Creem prices are whole cents.`,
    );
  else body.price = price.unit_amount;
  if (r) {
    const period = billing(r.interval, r.interval_count);
    if ("skip" in period) return period;
    Object.assign(body, period);
    if (body.price === 0)
      return skip("free_recurring_unsupported", "Creem refuses a recurring product at price 0.");
    const days = trialDays("day", r.trial_period_days, warnings);
    if (days) body.trialPeriodDays = days;
  }
  if (body.price !== 0 && body.price! < 100)
    return skip(
      "price_below_minimum",
      `Creem prices are 0 or at least 100 (one whole unit); this one is ${body.price}.`,
    );
  if (price.tax_behavior === "inclusive") body.taxMode = "inclusive";
  else if (price.tax_behavior === "exclusive") body.taxMode = "exclusive";
  return { body };
}

/**
 * The Creem product names of a product's prices: the product name, plus the
 * nickname or interval when more than one of its prices maps, plus the
 * currency when two names would still be the same. An active price counts its
 * active siblings only, for both, so `--include-archived` renames nothing.
 */
function priceNames(product: Stripe.Product, prices: Stripe.Price[]): Map<string, string> {
  const maps = prices.filter((p) => !unsupported(p) && !("skip" in mapPrice(p, [])));
  const live = maps.filter((p) => p.active);
  const base = new Map(
    prices.map((p) => {
      const siblings = !maps.includes(p) ? prices : p.active ? live : maps;
      const name =
        siblings.length > 1
          ? `${product.name} - ${p.nickname?.trim() || intervalName(p)}`
          : product.name;
      return [p.id, name];
    }),
  );
  return new Map(
    prices.map((p) => {
      const name = base.get(p.id)!;
      const twin =
        maps.includes(p) &&
        (p.active ? live : maps).some(
          (o) => o !== p && base.get(o.id) === name && o.currency !== p.currency,
        );
      return [p.id, twin ? `${name} (${p.currency.toUpperCase()})` : name];
    }),
  );
}

/** The Creem meter for a Billing Meter, or why it is skipped. */
function mapMeter(
  meter: Stripe.Billing.Meter,
  unitLabel: string | undefined,
  warnings: MigrationIssue[],
):
  | { body: CreateMeterApiRequestDto & { aggregation: "sum" | "count" } }
  | { skip: MigrationIssue } {
  const formula = meter.default_aggregation.formula;
  const aggregation = formula === "sum" ? "sum" : formula === "count" ? "count" : undefined;
  if (!aggregation)
    return {
      skip: issue(
        "aggregation_unsupported",
        `Creem meters don't take Stripe's "${formula}" aggregation; set this meter up in Creem.`,
      ),
    };
  const body: CreateMeterApiRequestDto & { aggregation: "sum" | "count" } = {
    externalId: meter.id,
    name: meter.display_name,
    eventName: meter.event_name,
    aggregation,
  };
  if (aggregation === "sum") body.aggregationProperty = meter.value_settings?.event_payload_key;
  if (!unitLabel)
    warnings.push(
      issue(
        "unit_label_from_event_name",
        `No Stripe product of a price on this meter has a unit label, so the Creem unit label is the event name, "${meter.event_name}". It names the meter's credit bucket and can't change once the meter exists.`,
      ),
    );
  body.unitLabel = unitLabel ?? meter.event_name;
  return { body };
}

const stripe = (value: unknown) => ` (Stripe: ${String(value)})`;

/** How a Creem meter differs from what a Billing Meter maps to: shown, never matched on. */
function meterDifferences(m: MeterApiResponseDto, body: CreateMeterApiRequestDto): string[] {
  const list: string[] = [];
  if (m.eventName !== body.eventName)
    list.push(`event name ${m.eventName}${stripe(body.eventName)}`);
  if (m.aggregation !== body.aggregation)
    list.push(`aggregation ${m.aggregation}${stripe(body.aggregation)}`);
  else if (body.aggregationProperty && m.aggregationProperty !== body.aggregationProperty)
    list.push(`aggregation property ${m.aggregationProperty}${stripe(body.aggregationProperty)}`);
  if (m.unitLabel !== body.unitLabel)
    list.push(`unit label ${m.unitLabel}${stripe(body.unitLabel)}`);
  if (m.status === "archived") list.push("archived");
  return list;
}

/** How a Creem product differs from what a price maps to: shown, never matched on. */
function productDifferences(p: ProductEntity, body: ProductBody): string[] {
  const list: string[] = [];
  if (p.price !== body.price) list.push(`price ${p.price}${stripe(body.price)}`);
  if (p.currency.toUpperCase() !== body.currency)
    list.push(`currency ${p.currency}${stripe(body.currency)}`);
  if (p.billingType !== body.billingType)
    list.push(`billing type ${p.billingType}${stripe(body.billingType)}`);
  else if (body.billingPeriod && p.billingPeriod !== body.billingPeriod)
    list.push(`billing period ${p.billingPeriod}${stripe(body.billingPeriod)}`);
  if (p.status === "archived") list.push("archived");
  return list;
}

const DISCOUNT_CODE_MAX = 14;
const DISCOUNT_NAME_MAX = 40;
const PERIOD_MONTHS: Record<string, number> = {
  "every-month": 1,
  "every-three-months": 3,
  "every-six-months": 6,
  "every-year": 12,
};
/** A product's billing period in whole months: 0 for one-time, `undefined` for days and weeks. */
const periodMonths = (b: {
  billingType?: string;
  billingPeriod?: string;
  recurringInterval?: string | null;
  recurringIntervalCount?: number | null;
}) =>
  b.billingType !== "recurring"
    ? 0
    : b.billingPeriod === "custom"
      ? ({ month: 1, year: 12 }[b.recurringInterval as string] ?? NaN) *
          (b.recurringIntervalCount ?? 1) || undefined
      : PERIOD_MONTHS[b.billingPeriod ?? ""];
const UNIT_DAYS: Record<string, number> = { day: 1, week: 7 };
/**
 * How long a billing period is, in days, to order a group's members. Months
 * count as twelfths of a year, so 12 months and a year are the same period and
 * their prices decide the order.
 */
const periodDays = (b: ProductBody) => {
  const months = periodMonths(b);
  if (months) return months * (365.25 / 12);
  if (b.billingPeriod === "custom")
    return (UNIT_DAYS[b.recurringInterval ?? ""] ?? 0) * (b.recurringIntervalCount ?? 1);
  return b.billingPeriod === "every-day" ? 1 : 0;
};
/** The billing cycles of a `period`-month product that start within `months` months. */
const cyclesOf = (months: number, period: number) => Math.ceil(months / period);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Why a product with this period in months doesn't take the discount's count. */
const cycleReason = (months: number, period: number | undefined) =>
  period === undefined
    ? "not billed in whole months"
    : `${plural(months, "month")} are ${plural(cyclesOf(months, period), "billing cycle")} of ${plural(period, "month")}`;

/** A repeating coupon's months in Stripe, its cycle count in Creem, and the products it leaves out. */
interface Repeating {
  months: number;
  /** `undefined` when only one-time products keep the discount. */
  cycles: number | undefined;
  dropped: { key: string; why: string }[];
}
const narrowedWarning = ({ months, cycles, dropped }: Repeating) => {
  const list = dropped.map((p) => `${p.key} (${p.why})`).join(", ");
  return issue(
    "discount_products_narrowed",
    cycles === undefined
      ? `Creem counts a repeating discount in billing cycles of whole months, so it applies only to the one-time products, once. It doesn't apply to: ${list}.`
      : `Creem counts a repeating discount in billing cycles, not months: it lasts ${plural(cycles, "billing cycle")}, the ones that start within Stripe's ${plural(months, "month")} on the products it keeps. It doesn't apply to: ${list}.`,
  );
};

/**
 * Stripe applies a repeating coupon to the charges in its first months; Creem
 * counts billing cycles (the checkout feeds `duration_in_months` to the
 * payment provider as a cycle count). Per product the months are the cycles
 * that start within them, rounded up. The products are grouped by their count;
 * the largest group stays (on a tie the one with monthly products, else the
 * smaller count), so the discount is narrower than in Stripe, never looser.
 * One-time products are billed once either way and stay; products billed in
 * days or weeks get no count. `undefined` when no product is left.
 */
function repeatingCycles(
  months: number,
  applies: string[],
  periodOf: (key: string) => number | undefined,
): (Repeating & { keep: string[] }) | undefined {
  const groups = new Map<number, string[]>();
  for (const k of applies) {
    const period = periodOf(k);
    if (period)
      groups.set(cyclesOf(months, period), [...(groups.get(cyclesOf(months, period)) ?? []), k]);
  }
  const monthly = (keys: string[]) => keys.some((k) => periodOf(k) === 1);
  const [best] = [...groups].sort(
    ([a, x], [b, y]) => y.length - x.length || Number(monthly(y)) - Number(monthly(x)) || a - b,
  );
  const kept = new Set([...(best?.[1] ?? []), ...applies.filter((k) => periodOf(k) === 0)]);
  if (!kept.size) return undefined;
  const dropped = applies
    .filter((k) => !kept.has(k))
    .map((key) => ({ key, why: cycleReason(months, periodOf(key)) }));
  return { months, cycles: best?.[0], keep: [...kept], dropped };
}

/**
 * A redeemed discount keeps its count in Creem (`discount_redeemed`), so a
 * planned count that differs gives way to the stored one, on the products it
 * fits: those whose cycles are that count, and the one-time ones. `undefined`
 * when no recurring product fits it: the update then fails as before.
 */
function storedCount(
  { months }: Repeating,
  applies: string[],
  cycles: number,
  periodOf: (key: string) => number | undefined,
): (Repeating & { keep: string[] }) | undefined {
  const fits = (k: string) => {
    const period = periodOf(k);
    return period === 0 || (!!period && cyclesOf(months, period) === cycles);
  };
  if (!applies.some((k) => periodOf(k) && fits(k))) return undefined;
  const dropped = applies.filter((k) => !fits(k));
  return {
    months,
    cycles,
    keep: applies.filter(fits),
    dropped: dropped.map((key) => ({ key, why: cycleReason(months, periodOf(key)) })),
  };
}

/** Whether `body` changes what a redeemed discount keeps: amount, type, currency and duration. */
const changesTerms = (d: DiscountEntity, body: Partial<DiscountBody>) =>
  (["type", "percentage", "amount", "currency", "duration", "durationInMonths"] as const).some(
    (k) => body[k] !== undefined && body[k] !== d[k],
  );

/** The `discount_count_kept` warning. */
const countKept = (id: string, stored: number, planned: number) =>
  issue(
    "discount_count_kept",
    `Creem discount ${id} has been redeemed, so its ${plural(stored, "billing cycle")} can't change to ${plural(planned, "billing cycle")} (\`discount_redeemed\`): it keeps them, on the products they fit. For the new count, create a new discount code in Creem.`,
  );

/** Why a fixed discount leaves out `keys`: they are in another currency. */
const currencyWarning = (currency: string, keys: string[]) =>
  issue(
    "discount_currency_mismatch",
    `The discount is in ${currency}, and Creem doesn't convert it, so it doesn't apply to the products in another currency: ${keys.join(", ")}.`,
  );

/** The products a discount can name: the planned ones by key, and what each Stripe product left out. */
interface Planned {
  bodies: Map<string, ProductBody>;
  keysOf: (productId: string) => string[];
  /** Keys of a Stripe product's prices that are not migrated; the product id when it wasn't read. */
  skippedOf: (productId: string) => string[];
}

/**
 * The Creem discount for a promotion code, or for a coupon without any, or
 * `undefined` with the skip reason on the item. Stripe counts redemptions
 * over the code's life and Creem from zero, so only what is left carries over.
 */
function planDiscount(
  coupon: Stripe.Coupon,
  code: Stripe.PromotionCode | null,
  planned: Planned,
  now: Date,
  item: MigrationItem,
): { body: DiscountBody; repeating?: Repeating; otherCurrency: string[] } | undefined {
  const skip = (reason: string, message: string) => {
    item.reason = issue(reason, message);
    return undefined;
  };
  if (!code && !CREEM_KEY.test(coupon.id))
    return skip(
      "key_unusable",
      `The coupon id "${coupon.id}" isn't a valid Creem key (letters, digits, _ - . : and at most 255 characters), and the coupon has no promotion code to key it by. Add a promotion code to it in Stripe, or create the discount in Creem.`,
    );
  if (code && !code.active)
    return skip(
      "inactive",
      "The promotion code is inactive in Stripe. A Creem discount can't be inactive, so it isn't written.",
    );
  if (!coupon.valid)
    return skip(
      "coupon_invalid",
      "The coupon can no longer be redeemed in Stripe: its redeem-by date passed or its redemptions are used up.",
    );
  if (code) {
    const r = code.restrictions;
    const restrictions = [
      r.first_time_transaction ? "first-time customers" : "",
      r.minimum_amount != null
        ? `orders of at least ${r.minimum_amount} ${(r.minimum_amount_currency ?? "").toUpperCase()}`
        : "",
      code.customer || code.customer_account ? "one customer" : "",
    ].filter(Boolean);
    if (restrictions.length)
      return skip(
        "restrictions_unsupported",
        `The promotion code is restricted to ${restrictions.join(" and ")}; Creem discounts have no such restriction, so it isn't migrated rather than migrated looser.`,
      );
    if (code.code.length > DISCOUNT_CODE_MAX)
      return skip(
        "discount_code_too_long",
        `Creem codes have at most ${DISCOUNT_CODE_MAX} characters; ${code.code} has ${code.code.length}. Create it in Creem with a shorter code.`,
      );
  }
  const ends = [coupon.redeem_by, code?.expires_at].filter((t): t is number => t != null);
  const expiry = ends.length ? new Date(Math.min(...ends) * 1000) : undefined;
  if (expiry && expiry.getTime() <= now.getTime())
    return skip("discount_expired", `The code expired at ${expiry.toISOString()}.`);
  const left = (max: number | null, used: number) => (max == null ? undefined : max - used);
  const codeLeft = code ? left(code.max_redemptions, code.times_redeemed) : undefined;
  const couponLeft = left(coupon.max_redemptions, coupon.times_redeemed);
  const limits = [codeLeft, couponLeft].filter((n): n is number => n !== undefined);
  const maxRedemptions = limits.length ? Math.min(...limits) : undefined;
  if (maxRedemptions !== undefined && maxRedemptions <= 0)
    return skip("discount_used_up", "Every redemption the limit allows is used in Stripe.");
  let value: Pick<DiscountBody, "type" | "percentage" | "amount" | "currency">;
  if (coupon.percent_off != null) {
    if (!(coupon.percent_off >= 1 && coupon.percent_off <= 100))
      return skip(
        "discount_amount_unsupported",
        `Creem percentage discounts are 1 to 100%; this one is ${coupon.percent_off}%.`,
      );
    value = { type: "percentage", percentage: coupon.percent_off };
  } else {
    const currency = (coupon.currency ?? "").toUpperCase();
    if (currency !== "USD" && currency !== "EUR") {
      const options = Object.entries(coupon.currency_options ?? {})
        .filter(([c]) => c === "usd" || c === "eur")
        .map(([c, o]) => `${c.toUpperCase()} ${o.amount_off}`);
      return skip(
        "currency_unsupported",
        `The coupon is in ${currency}; Creem discounts are in USD or EUR, and the migrator converts no currency.` +
          (options.length ? ` Its currency options name ${options.join(" and ")}.` : ""),
      );
    }
    value = { type: "fixed", amount: coupon.amount_off ?? 0, currency };
  }
  let duration = coupon.duration as DiscountBody["duration"];
  let months = coupon.duration_in_months ?? undefined;
  if (
    !["once", "forever", "repeating"].includes(duration) ||
    (duration === "repeating" && !(months && months <= FULL_DISCOUNT_CYCLES))
  )
    return skip(
      "duration_unsupported",
      `Creem discounts last once, forever, or 1 to ${FULL_DISCOUNT_CYCLES} billing cycles; this one is ${duration}${months ? ` for ${months} months` : ""}.`,
    );
  // Warnings of a discount that is written; a skipped one carries only its reason.
  const notes: MigrationIssue[] = [];
  const restricted = coupon.applies_to?.products ?? [];
  let applies: string[];
  if (restricted.length) {
    applies = restricted.flatMap(planned.keysOf);
    const missing = restricted.flatMap(planned.skippedOf);
    if (applies.length && missing.length)
      notes.push(
        issue(
          "discount_products_partially_migrated",
          `The discount applies only to the migrated prices. Not migrated: ${missing.join(", ")}.`,
        ),
      );
  } else {
    // Every migrated product that sells, so not the archived ones.
    applies = [...planned.bodies].filter(([, b]) => b.status !== "archived").map(([k]) => k);
  }
  if (!applies.length)
    return skip("no_migrated_products", "None of the products the coupon applies to is migrated.");
  // Creem converts no amounts, so a fixed discount stays on products in its own currency.
  let otherCurrency: string[] = [];
  if (value.type === "fixed") {
    otherCurrency = applies.filter((k) => planned.bodies.get(k)!.currency !== value.currency);
    applies = applies.filter((k) => planned.bodies.get(k)!.currency === value.currency);
    const warning = currencyWarning(value.currency!, otherCurrency);
    if (!applies.length) return skip(warning.code, warning.message);
    if (otherCurrency.length) notes.push(warning);
  }
  let repeating: Repeating | undefined;
  if (duration === "repeating") {
    const counted = repeatingCycles(months!, applies, (k) => periodMonths(planned.bodies.get(k)!));
    if (!counted)
      return skip(
        "duration_unsupported",
        "Creem counts a repeating discount in billing cycles, not months, and none of the discount's products is billed in whole months. Create it in Creem with a cycle count.",
      );
    const { keep, ...cycles } = counted;
    if (cycles.dropped.length) notes.push(narrowedWarning(cycles));
    // With one-time products only, the count doesn't matter: they are charged once.
    [applies, repeating, months] = [keep, cycles, cycles.cycles ?? months];
  }
  if (!restricted.length)
    notes.unshift(
      issue(
        "discount_applies_to_all",
        `Stripe applies the coupon to every product; in Creem it applies to the ${applies.length} migrated products it can. Add it to products you create later.`,
      ),
    );
  // Creem refuses 100% off forever and asks for repeating with its maximum instead.
  if (duration === "forever" && value.percentage === 100) {
    duration = "repeating";
    months = FULL_DISCOUNT_CYCLES;
    notes.push(
      issue(
        "discount_forever_repeating",
        `Creem has no 100% discount forever; it becomes repeating for ${FULL_DISCOUNT_CYCLES} billing cycles, as Creem advises.`,
      ),
    );
  }
  item.warnings.push(...notes);
  let name = coupon.name?.trim() || code?.code || coupon.id;
  if (name.length > DISCOUNT_NAME_MAX) {
    name = name.slice(0, DISCOUNT_NAME_MAX).trimEnd();
    item.warnings.push(
      issue(
        "discount_name_truncated",
        `Creem discount names have at most ${DISCOUNT_NAME_MAX} characters; the name becomes "${name}".`,
      ),
    );
  }
  if (!code)
    item.warnings.push(
      issue(
        "discount_code_generated",
        "The coupon has no promotion code, so Creem generates a code; the report of the run names it.",
      ),
    );
  const body: DiscountBody = {
    externalId: code?.id ?? coupon.id,
    name,
    ...(code ? { code: code.code } : {}),
    ...value,
    duration,
    ...(duration === "repeating" ? { durationInMonths: months } : {}),
    ...(maxRedemptions !== undefined ? { maxRedemptions } : {}),
    ...(expiry ? { expiryDate: expiry } : {}),
    appliesToProductExternalIds: [...new Set(applies)].sort(),
  };
  return { body, repeating, otherCurrency };
}

/**
 * Maps a Stripe account's catalog (Billing Meters, and one product per price)
 * onto a Creem store: the requests that make the store match it, and the
 * report of every item. Pure: it reads nothing and writes nothing.
 *
 * Several migrated recurring prices of one Stripe product become a product
 * group, and coupons become discounts: one per promotion code, or one per
 * coupon without any.
 *
 * `creemCatalog` is the store's existing products, groups, discounts and meters. A stored object
 * with the key gets the keyed upsert, which changes only what differs; an
 * unkeyed look-alike is a proposal, adopted only when `adoption` answers it.
 */
export function fromStripe(
  objects: StripeObjects,
  creemCatalog: CreemCatalog,
  options: FromStripeOptions = {},
): MigrationPlan {
  const byKey = <T extends { externalId: string | null }>(list: T[]) =>
    new Map(list.filter((o) => o.externalId).map((o) => [o.externalId as string, o]));
  const creemMeters = creemCatalog.meters ?? [];
  const metersByKey = byKey<MeterApiResponseDto>(creemMeters);
  const productsByKey = byKey<ProductEntity>(creemCatalog.products);
  // A product migrated under another key of the price: its lookup key changed in Stripe since.
  // Not when another price this run writes now has that key: Stripe transferred the lookup key
  // to it. A price the run skips (unsupported, unmappable, product not read) writes no product,
  // so its key doesn't count, and the old price's product is still offered the move.
  const readProducts = new Set(objects.products.map((p) => p.id));
  const writes = (price: Stripe.Price) =>
    readProducts.has(productIdOf(price)) && !unsupported(price) && !("skip" in mapPrice(price, []));
  const keys = new Set(objects.prices.filter(writes).map(priceKey));
  const movedFrom = new Map<string, ProductEntity>();
  for (const price of objects.prices) {
    const key = priceKey(price);
    const moved = creemCatalog.products.find(
      (p) =>
        p.externalId &&
        p.externalId !== key &&
        !keys.has(p.externalId) &&
        p.metadata?.stripe_price_id === price.id,
    );
    if (moved && !productsByKey.has(key)) movedFrom.set(key, moved);
  }
  // Moving a key is proposed like an adoption; the shared matcher proposes unkeyed objects only.
  const answers = Object.entries(options.adoption ?? {});
  const isMove = ([id]: [string, string]) => movedFrom.has(id.slice("adopt:".length));
  const adoption = adoptionMatcher(Object.fromEntries(answers.filter((a) => !isMove(a))));
  const keyMoves = adoptionMatcher(Object.fromEntries(answers.filter(isMove)));
  const productsById = new Map(objects.products.map((p) => [p.id, p]));
  const adoptions: MigrationRequest[] = [];
  const meterRequests: MigrationRequest[] = [];
  const productRequests: MigrationRequest[] = [];
  const groupRequests: MigrationRequest[] = [];
  const discountRequests: MigrationRequest[] = [];
  const meterItems: MigrationItem[] = [];
  const productItems: MigrationItem[] = [];
  const groupItems: MigrationItem[] = [];
  const discountItems: MigrationItem[] = [];
  /** Keys of stored products whose billing period this run changes. */
  const periodChanges = new Set<string>();
  /** The body of every product the run writes, by key: what groups and discounts can name. */
  const planned = new Map<string, ProductBody>();

  // ---- meters; a meter's unit label is the unit label of a product priced on it
  const unitLabels = new Map<string, string>();
  for (const price of objects.prices) {
    const meter = price.recurring?.meter;
    const label = productsById.get(productIdOf(price))?.unit_label;
    if (meter && label && !unitLabels.has(meter)) unitLabels.set(meter, label);
  }
  for (const meter of objects.meters) {
    const item = newItem({
      kind: "meter",
      key: meter.id,
      name: meter.display_name,
      source: { type: "meter", id: meter.id },
      action: "skip",
    });
    meterItems.push(item);
    const mapped = mapMeter(meter, unitLabels.get(meter.id), item.warnings);
    if ("skip" in mapped) {
      item.reason = mapped.skip;
      item.creem_id = metersByKey.get(meter.id)?.id ?? null;
      continue;
    }
    const { body } = mapped;
    const found = adoption.match(
      "meter",
      meter.id,
      metersByKey,
      creemMeters,
      creemMeters.filter((m) => sameName(m.name, body.name!)),
      (m) => meterDifferences(m, body),
      item,
    );
    if (found.rejected || found.pending) {
      item.creem_id = found.pending?.length === 1 ? found.pending[0].id : null;
      item.reason = found.rejected ?? adoption.unconfirmed("meter", meter.id, found.pending!);
      continue;
    }
    item.status = "pending";
    const existing = found.existing;
    item.action = existing ? "update" : "create";
    item.creem_id = existing?.id ?? null;
    if (item.adopted_from) {
      // The PATCH gives the key; event name and unit label can't change after create.
      const update: MeterUpdate = {
        externalId: meter.id,
        name: body.name,
        aggregation: body.aggregation,
      };
      if (body.aggregationProperty) update.aggregationProperty = body.aggregationProperty;
      adoptions.push({
        type: "adopt_meter",
        key: meter.id,
        request: { id: existing!.id, updateMeterApiRequestDto: update },
      });
    } else
      meterRequests.push({
        type: "upsert_meter",
        key: meter.id,
        request: { createMeterApiRequestDto: body },
      });
  }

  // ---- products: one per price
  const pricesOf = new Map<string, Stripe.Price[]>();
  for (const price of objects.prices) {
    const id = productIdOf(price);
    pricesOf.set(id, [...(pricesOf.get(id) ?? []), price]);
  }
  // A lookup key can be another price's id: one Creem key for two prices.
  const pricesByKey = new Map<string, Stripe.Price[]>();
  for (const price of objects.prices)
    pricesByKey.set(priceKey(price), [...(pricesByKey.get(priceKey(price)) ?? []), price]);
  /** Fails an item whose key another price has too; nothing is written for either. */
  const collides = (item: MigrationItem, price: Stripe.Price): boolean => {
    const others = (pricesByKey.get(item.key) ?? []).filter((p) => p.id !== price.id);
    if (!others.length) return false;
    const whose = (p: Stripe.Price) =>
      p.id === item.key
        ? `the id of Stripe price ${p.id}`
        : `the lookup key of Stripe price ${p.id}`;
    item.status = "failed";
    item.error = {
      code: "key_collision",
      message: `The key ${item.key} is ${[price, ...others].map(whose).join(" and ")}; one Creem product can't stand for both, so neither is migrated.`,
      status: null,
      hint: "Give the price another lookup key in Stripe, then re-run.",
    };
    return true;
  };
  const mapProductPrice = (price: Stripe.Price, product: Stripe.Product, name: string) => {
    const key = priceKey(price);
    const item = newItem({
      kind: "product",
      key,
      name,
      source: { type: "price", id: price.id, product_id: product.id },
      action: "skip",
    });
    productItems.push(item);
    if (collides(item, price)) return;
    item.creem_id = productsByKey.get(key)?.id ?? null;
    const reason = unsupported(price);
    if (reason) {
      item.reason = reason;
      return;
    }
    const priced = mapPrice(price, item.warnings);
    if ("skip" in priced) {
      item.reason = priced.skip;
      return;
    }
    const body: ProductBody = {
      externalId: key,
      name,
      description: product.description?.trim() || name,
      ...priced.body,
    };
    if (!price.active || !product.active) body.status = "archived";
    if (product.images?.length)
      item.warnings.push(
        issue("image_not_migrated", "The product images are not migrated; add them in Creem."),
      );
    const moved = movedFrom.get(key);
    // The moved product is offered as if it had no key; its PATCH gives it the new one.
    const movable = moved && [{ ...moved, externalId: null }];
    const found = movable
      ? keyMoves.match(
          "product",
          key,
          new Map(),
          movable,
          movable,
          (p) => [`key ${moved.externalId}${stripe(key)}`, ...productDifferences(p, body)],
          item,
        )
      : adoption.match(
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
          (p) => productDifferences(p, body),
          item,
        );
    if (found.rejected || found.pending) {
      item.creem_id = found.pending?.length === 1 ? found.pending[0].id : null;
      item.reason =
        found.rejected ??
        (moved
          ? issue(
              "adoption_unconfirmed",
              `Creem product ${moved.id} was migrated from this price with the key ${moved.externalId}; the price's key is now ${key}. Answer the proposal: move the key to it (in a terminal, or with --adopt ${key}=${moved.id}) or create a new product (--adopt ${key}=new).`,
            )
          : adoption.unconfirmed("product", key, found.pending!));
      return;
    }
    const existing = found.existing;
    // A sent `metadata` replaces the stored one: the stored keys are sent back,
    // without a lookup key that no longer applies.
    const { stripe_lookup_key: _replaced, ...stored } = existing?.metadata ?? {};
    body.metadata = {
      ...stored,
      ...product.metadata,
      ...price.metadata,
      stripe_product_id: product.id,
      stripe_price_id: price.id,
      ...(key !== price.lookup_key && price.lookup_key
        ? { stripe_lookup_key: price.lookup_key }
        : {}),
    };
    if (price.lookup_key && key !== price.lookup_key)
      item.warnings.push(
        issue(
          "lookup_key_replaced",
          `Stripe's lookup key "${price.lookup_key}" isn't a valid Creem key (letters, digits, _ - . : and at most 255 characters), so the key is the price id ${price.id}; the lookup key is kept in metadata.stripe_lookup_key.`,
        ),
      );
    if (existing?.payWhatYouWant && !body.payWhatYouWant && body.billingType === "onetime")
      body.payWhatYouWant = false;
    if (existing?.status === "archived" && body.status !== "archived")
      item.warnings.push(
        issue("creem_product_archived", "The Creem product is archived; it stays archived."),
      );
    item.status = "pending";
    planned.set(key, body);
    if (!existing) {
      item.action = "create";
      productRequests.push({
        type: "upsert_product",
        key,
        request: { createProductRequestEntity: body },
      });
      return;
    }
    if (billingPeriodKey(existing) !== billingPeriodKey(body)) periodChanges.add(key);
    item.creem_id = existing.id;
    item.action = "update";
    const { externalId: _key, ...update } = body;
    // Only a PATCH by id can adopt, or clear a trial (the upsert takes no `null`).
    const clearsTrial = Boolean(existing.trialPeriodDays) && !body.trialPeriodDays;
    if (item.adopted_from || clearsTrial)
      (item.adopted_from ? adoptions : productRequests).push({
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
      productRequests.push({
        type: "upsert_product",
        key,
        request: { createProductRequestEntity: body },
      });
  };

  for (const product of objects.products) {
    const prices = pricesOf.get(product.id) ?? [];
    if (!prices.length) {
      productItems.push(
        newItem({
          kind: "product",
          key: product.id,
          name: product.name,
          source: { type: "product", id: product.id },
          action: "skip",
          reason: issue(
            "no_price",
            `The Stripe product has no ${options.includeArchived ? "" : "active "}price, so there is nothing to sell in Creem.`,
          ),
        }),
      );
      continue;
    }
    const names = priceNames(product, prices);
    for (const price of prices) mapProductPrice(price, product, names.get(price.id)!);
  }
  // Active prices of a product that wasn't read: an archived one.
  for (const price of objects.prices) {
    const productId = productIdOf(price);
    if (productsById.has(productId)) continue;
    const item = newItem({
      kind: "product",
      key: priceKey(price),
      name: price.nickname?.trim() || price.id,
      source: { type: "price", id: price.id, product_id: productId },
      action: "skip",
      reason: options.includeArchived
        ? issue("product_not_found", `Stripe returned no product ${productId} for the price.`)
        : issue(
            "archived",
            `The Stripe product ${productId} is archived (--include-archived writes it archived).`,
          ),
    });
    productItems.push(item);
    collides(item, price);
  }

  // ---- product groups: two or more migrated recurring prices of one Stripe product
  const groupsByKey = byKey<ProductGroupEntity>(creemCatalog.productGroups);
  const creemById = new Map(creemCatalog.products.map((p) => [p.id, p] as const));
  const keysOf = (productId: string) =>
    productItems
      .filter((i) => i.source.product_id === productId && planned.has(i.key))
      .map((i) => i.key);
  for (const product of objects.products) {
    const members = keysOf(product.id)
      .map((key) => [key, planned.get(key)!] as const)
      .filter(([, b]) => b.billingType === "recurring" && b.status !== "archived")
      .sort(
        ([ka, a], [kb, b]) =>
          periodDays(a) - periodDays(b) || a.price! - b.price! || (ka < kb ? -1 : 1),
      )
      .map(([key]) => key);
    if (members.length < 2) continue;
    const key = product.id;
    const item = newItem({
      kind: "product_group",
      key,
      name: product.name,
      source: { type: "product", id: key },
      action: "skip",
      members,
    });
    groupItems.push(item);
    // Creem's group names have at least 3 characters (the API doesn't trim them).
    if (product.name.length < 3) {
      item.creem_id = groupsByKey.get(key)?.id ?? null;
      item.reason = issue(
        "group_name_too_short",
        `Creem product group names have at least 3 characters; "${product.name}" has ${product.name.length}. Its products are migrated; group them in Creem.`,
      );
      continue;
    }
    const found = adoption.match(
      "product_group",
      key,
      groupsByKey,
      creemCatalog.productGroups,
      creemCatalog.productGroups.filter((g) => sameName(g.name, product.name)),
      (g) => [
        ...(g.products.length !== members.length
          ? [`${g.products.length} products${stripe(members.length)}`]
          : []),
        ...(g.upgradesEnabled ? [] : ["upgrades off"]),
      ],
      item,
    );
    if (found.rejected || found.pending) {
      item.creem_id = found.pending?.length === 1 ? found.pending[0].id : null;
      item.reason = found.rejected ?? adoption.unconfirmed("product_group", key, found.pending!);
      continue;
    }
    const existing = found.existing;
    item.status = "pending";
    item.action = existing ? "update" : "create";
    item.creem_id = existing?.id ?? null;
    // `products` is the complete ordered list. A member this run adopts that is
    // already in the group is named by its id, so it stays whether its adoption
    // works or not; the merchant's other members stay after the migrated ones.
    const stored = new Set(existing?.products.map((p) => p.id));
    const adoptedId = (k: string) => productItems.find((i) => i.key === k)?.adopted_from;
    const list: GroupBody["products"] = members.map((k) => {
      const id = adoptedId(k);
      return id && stored.has(id) ? { id } : { externalId: k };
    });
    // A stored member made from another price of this product is one Stripe no longer
    // groups (archived, skipped, one-time): it leaves. It is keyed by a price this run
    // read, or its metadata names this product (an archived price isn't read without
    // --include-archived). Others are the merchant's.
    const own = new Set((pricesOf.get(product.id) ?? []).map(priceKey));
    const memberPrices = new Set(
      productItems.filter((i) => members.includes(i.key)).map((i) => i.source.id),
    );
    const madeHere = (id: string) => {
      const meta = creemById.get(id)?.metadata;
      return (
        meta?.stripe_product_id === product.id &&
        typeof meta.stripe_price_id === "string" &&
        !memberPrices.has(meta.stripe_price_id)
      );
    };
    const removed: string[] = [];
    for (const p of existing?.products ?? []) {
      if (p.externalId && members.includes(p.externalId)) continue;
      if (list.some((m) => "id" in m && m.id === p.id)) continue;
      if ((p.externalId && own.has(p.externalId)) || madeHere(p.id))
        removed.push(p.externalId ?? p.id);
      else list.push({ id: p.id });
    }
    if (removed.length)
      item.warnings.push(
        issue(
          "group_product_removed",
          `Stripe doesn't group ${removed.join(", ")} with this product's prices any more (archived, skipped or one-time), so they leave the group.`,
        ),
      );
    const body = { externalId: key, name: product.name, upgradesEnabled: true, products: list };
    groupRequests.push(
      item.adopted_from
        ? {
            type: "adopt_product_group",
            key,
            request: { id: existing!.id, updateProductGroupRequestEntity: body },
          }
        : { type: "upsert_product_group", key, request: { createProductGroupRequestEntity: body } },
    );
  }
  // Keyed Creem groups that Stripe no longer groups stay as they are.
  for (const g of creemCatalog.productGroups) {
    const key = g.externalId ?? "";
    if (!key.startsWith("prod_") || groupItems.some((i) => i.key === key)) continue;
    groupItems.push(
      newItem({
        kind: "product_group",
        key,
        name: g.name,
        source: { type: "product", id: key },
        action: "skip",
        creem_id: g.id,
        reason: productsById.has(key)
          ? issue(
              "group_not_needed",
              "The Stripe product has fewer than two migrated recurring prices.",
            )
          : issue(
              "product_not_found",
              `Stripe returned no ${options.includeArchived ? "" : "active "}product ${key}.`,
            ),
        warnings: [
          issue(
            "orphaned",
            `Creem product group ${g.id} has this key and stays as it is. Delete it in Creem if its products shouldn't be grouped.`,
          ),
        ],
      }),
    );
  }

  // ---- discounts: one per promotion code, or one per coupon without any
  const discountsByKey = byKey<DiscountEntity>(creemCatalog.discounts);
  /** The key of each stored product: its own, or the one an adoption in this run gives it. */
  const keyOfProductId = new Map([
    ...creemCatalog.products
      .filter((p) => p.externalId)
      .map((p) => [p.id, p.externalId as string] as const),
    ...productItems
      .filter((i) => i.adopted_from && i.action !== "skip")
      .map((i) => [i.adopted_from as string, i.key] as const),
  ]);
  /**
   * The key of a stored product the migrator wrote: one carrying the `stripe_price_id` it
   * writes into metadata, or one this run adopts. A product with any other key is the merchant's.
   */
  const adoptedIds = new Set(
    productItems.filter((i) => i.adopted_from && i.action !== "skip").map((i) => i.adopted_from),
  );
  const migratedKey = (id: string) =>
    adoptedIds.has(id) || typeof creemById.get(id)?.metadata?.stripe_price_id === "string"
      ? keyOfProductId.get(id)
      : undefined;
  /** Products whose period isn't in Creem yet: created, or changed, in this run. */
  const created = new Set(productItems.filter((i) => i.action === "create").map((i) => i.key));
  // A new one-time product never sets the count: without it the discount fits the rest.
  const unsettled = (keys: string[]) =>
    keys.filter(
      (k) => (created.has(k) && periodMonths(planned.get(k)!) !== 0) || periodChanges.has(k),
    );
  /** Removal-only updates, sent before any product write. */
  const removals: MigrationRequest[] = [];
  const plannedProducts: Planned = {
    bodies: planned,
    keysOf,
    skippedOf: (productId) =>
      productsById.has(productId)
        ? productItems
            .filter((i) => i.source.product_id === productId && !planned.has(i.key))
            .map((i) => i.key)
        : [productId],
  };
  const codesOf = new Map<string, Stripe.PromotionCode[]>();
  for (const code of objects.promotionCodes)
    codesOf.set(couponIdOf(code), [...(codesOf.get(couponIdOf(code)) ?? []), code]);
  // A codeless coupon is keyed by its id, which the merchant can choose: it can be another
  // coupon's promotion code id, so two Stripe objects would write one Creem discount.
  const discountSources = new Map<string, string[]>();
  const claim = (key: string, what: string) =>
    discountSources.set(key, [...(discountSources.get(key) ?? []), what]);
  for (const code of objects.promotionCodes)
    claim(
      code.id,
      `the id of promotion code ${code.id} (${code.code}) of coupon ${couponIdOf(code)}`,
    );
  for (const coupon of objects.coupons)
    if (!codesOf.has(coupon.id))
      claim(coupon.id, `the id of coupon ${coupon.id}, which has no promotion code`);
  /** Fails a discount whose key another Stripe object has too; nothing is written for either. */
  const discountCollides = (item: MigrationItem): boolean => {
    const sources = discountSources.get(item.key) ?? [];
    if (sources.length < 2) return false;
    item.status = "failed";
    item.error = {
      code: "key_collision",
      message: `The key ${item.key} is ${sources.join(" and ")}; one Creem discount can't stand for both, so neither is migrated.`,
      status: null,
      hint: "Stripe can't rename a coupon: create the coupon again under another id, or give it a promotion code, then re-run.",
    };
    return true;
  };
  const now = options.now ?? new Date();
  /** A skipped or gone Stripe code whose keyed Creem discount buyers can still redeem. */
  const stillRedeemable = (item: MigrationItem) => {
    const stored = discountsByKey.get(item.key);
    if (stored?.status !== "active") return;
    item.creem_id = stored.id;
    item.warnings.push(
      issue(
        "orphaned",
        `Creem discount ${stored.id} has this key and stays active, so buyers can still redeem it. Expire or delete it in Creem if they shouldn't.`,
      ),
    );
  };
  for (const coupon of objects.coupons) {
    const codes = codesOf.get(coupon.id) ?? [];
    /** The discounts the coupon's limit is shared by, with the limit each gets. */
    const sharing: [MigrationItem, number][] = [];
    for (const code of codes.length ? codes : [null]) {
      const key = code?.id ?? coupon.id;
      const item = newItem({
        kind: "discount",
        key,
        name: code?.code ?? coupon.name ?? coupon.id,
        source: code
          ? { type: "promotion_code", id: code.id, coupon_id: coupon.id }
          : { type: "coupon", id: coupon.id },
        action: "skip",
      });
      discountItems.push(item);
      item.creem_id = discountsByKey.get(key)?.id ?? null;
      if (discountCollides(item)) continue;
      const mapped = planDiscount(coupon, code, plannedProducts, now, item);
      if (!mapped) {
        stillRedeemable(item);
        continue;
      }
      const { body, otherCurrency } = mapped;
      let { repeating } = mapped;
      sharing.push([item, body.maxRedemptions ?? Infinity]);
      const found = adoption.match(
        "discount",
        key,
        discountsByKey,
        creemCatalog.discounts,
        code
          ? creemCatalog.discounts.filter((d) => d.code.toUpperCase() === code.code.toUpperCase())
          : [],
        (d) =>
          [
            d.name !== body.name ? `name "${d.name}"${stripe(`"${body.name}"`)}` : "",
            d.type !== body.type ? `type ${d.type}${stripe(body.type)}` : "",
            d.duration !== body.duration ? `duration ${d.duration}${stripe(body.duration)}` : "",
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
      // A code another key holds is sent as it is: Creem's check answers `discount_code_taken`.
      if (!existing) {
        item.action = "create";
        discountRequests.push({
          type: "upsert_discount",
          key,
          request: { createDiscountRequestEntity: body },
          // A count computed from its products' periods doesn't fit without them.
          ...(repeating ? { dependsOn: unsettled(body.appliesToProductExternalIds!) } : {}),
        });
        continue;
      }
      item.action = "update";
      item.creem_id = existing.id;
      if (!code)
        item.warnings = item.warnings.map((w) =>
          w.code === "discount_code_generated"
            ? issue(w.code, `The coupon has no promotion code; Creem's code is ${existing.code}.`)
            : w,
        );
      const termsFixed = (existing.redeemCount ?? 0) > 0;
      const storedCycles = existing.durationInMonths;
      if (
        termsFixed &&
        repeating &&
        storedCycles != null &&
        storedCycles !== body.durationInMonths &&
        !changesTerms(existing, { ...body, durationInMonths: storedCycles })
      ) {
        const applies = [
          ...body.appliesToProductExternalIds!,
          ...repeating.dropped.map((d) => d.key),
        ];
        const fit = storedCount(repeating, applies, storedCycles, (k) =>
          periodMonths(planned.get(k)!),
        );
        if (fit) {
          item.warnings = item.warnings.filter((w) => w.code !== "discount_products_narrowed");
          item.warnings.push(countKept(existing.id, storedCycles, body.durationInMonths!));
          if (fit.dropped.length) item.warnings.push(narrowedWarning(fit));
          body.durationInMonths = storedCycles;
          body.appliesToProductExternalIds = fit.keep;
          repeating = fit;
        }
      }
      // The stored products stay, except, on a repeating discount, the migrated ones whose
      // cycles give another count: those this run leaves out, and those it doesn't name
      // (by their planned period, else the stored one). The migrated ones it lacks are added by key.
      const storedIds = existing.appliesToProducts ?? [];
      const wanted = body.appliesToProductExternalIds!;
      const offCount: Repeating["dropped"] = [];
      const unfit: { id: string; why: string }[] = [];
      const kept = storedIds.filter((id) => {
        const key = migratedKey(id);
        if (!repeating || (key && wanted.includes(key))) return true;
        if (repeating.dropped.some((d) => d.key === key)) return false;
        const billing = (key && planned.get(key)) || creemById.get(id);
        const period = billing && periodMonths(billing);
        if (
          !billing ||
          period === 0 ||
          (period && cyclesOf(repeating.months, period) === body.durationInMonths)
        )
          return true;
        if (key) offCount.push({ key, why: cycleReason(repeating.months, period) });
        else unfit.push({ id, why: cycleReason(repeating.months, period) });
        return !key;
      });
      if (offCount.length) {
        const warning = narrowedWarning({
          ...repeating!,
          dropped: [...repeating!.dropped, ...offCount],
        });
        item.warnings = [...item.warnings.filter((w) => w.code !== warning.code), warning];
      }
      const storedKeys = new Set(kept.map((id) => keyOfProductId.get(id)));
      const missing = wanted.filter((k) => !storedKeys.has(k));
      const unlisted = [...storedKeys].filter(
        (k): k is string => k !== undefined && !wanted.includes(k),
      );
      // A stored product in another currency that stays isn't one the discount leaves out.
      if (otherCurrency.some((k) => storedKeys.has(k))) {
        const left = otherCurrency.filter((k) => !storedKeys.has(k));
        item.warnings = item.warnings.flatMap((w) =>
          w.code !== "discount_currency_mismatch"
            ? [w]
            : left.length
              ? [currencyWarning(body.currency!, left)]
              : [],
        );
      }
      // The stored products that stay although Stripe doesn't name them, or the count doesn't fit them.
      const keptWhy = [
        unlisted.length
          ? `Stripe doesn't apply this discount to ${unlisted.join(", ")}. The migrator can't tell whether Stripe dropped them or you added them in Creem, so they stay; remove them in Creem if the discount shouldn't apply.`
          : "",
        unfit.length
          ? `The discount lasts ${plural(body.durationInMonths!, "billing cycle")} in Creem, which isn't Stripe's ${plural(repeating!.months, "month")} on ${unfit.map((p) => `${p.id} (${p.why})`).join(", ")}. The migrator didn't add ${unfit.length === 1 ? "it (it has no Stripe key)" : "them (they have no Stripe key)"}, so ${unfit.length === 1 ? "it stays" : "they stay"}; remove ${unfit.length === 1 ? "it" : "them"} in Creem if the discount shouldn't apply. This warning repeats on every run.`
          : "",
      ].filter(Boolean);
      if (keptWhy.length) item.warnings.push(issue("discount_product_kept", keptWhy.join(" ")));
      const { externalId: _key, appliesToProductExternalIds: _keys, ...fields } = body;
      const update: DiscountUpdate = { ...fields };
      // Creem refuses a limit below its own redemptions (`max_redemptions_below_redeemed`).
      const redeemed = existing.redeemCount ?? 0;
      if (body.maxRedemptions !== undefined && redeemed > body.maxRedemptions) {
        item.warnings.push(
          issue(
            "discount_redemptions_exhausted",
            `Stripe and Creem together used the redemption limit, so the Creem limit becomes its ${redeemed} redemptions so far and the code can't be redeemed again.`,
          ),
        );
        update.maxRedemptions = redeemed;
      }
      // The products the count leaves out leave first, in a request of their own.
      // Products whose period changes leave every stored repeating discount
      // first too (`guardPeriodChanges`, below); naming the set here puts back
      // the ones the new count fits.
      const detached = storedIds.filter((id) => !kept.includes(id));
      // Not before an update Creem refuses: the products would leave for nothing.
      if (detached.length && kept.length && !(termsFixed && changesTerms(existing, body)))
        removals.push({
          type: "detach_discount_products",
          key,
          request: { id: existing.id, updateDiscountRequestEntity: { appliesToProducts: kept } },
          removed: detached.map((id) => keyOfProductId.get(id) ?? id),
        });
      const periodChanged =
        existing.duration === "repeating" &&
        storedIds.some((id) => periodChanges.has(keyOfProductId.get(id) ?? ""));
      if (missing.length || kept.length < storedIds.length || periodChanged) {
        update.appliesToProducts = kept;
        if (missing.length) update.appliesToProductExternalIds = missing;
      }
      const dependsOn =
        repeating &&
        unsettled([
          ...new Set([...kept.flatMap((id) => keyOfProductId.get(id) ?? []), ...missing]),
        ]);
      // Clearing a limit or an expiry takes `null`, which only a PATCH by id sends.
      if (existing.maxRedemptions != null && body.maxRedemptions === undefined)
        update.maxRedemptions = null;
      if (existing.expiryDate && !body.expiryDate) update.expiryDate = null;
      discountRequests.push(
        item.adopted_from || clearsField(update)
          ? {
              type: item.adopted_from ? "adopt_discount" : "update_discount",
              key,
              request: {
                id: existing.id,
                updateDiscountRequestEntity: {
                  ...(item.adopted_from ? { externalId: key } : {}),
                  ...update,
                },
              },
              ...(dependsOn ? { dependsOn } : {}),
            }
          : {
              type: "upsert_discount",
              key,
              request: {
                createDiscountRequestEntity: { ...(update as DiscountBody), externalId: key },
              },
              ...(dependsOn ? { dependsOn } : {}),
            },
      );
    }
    // Creem can't share a limit: each code gets its own, and together they may exceed it.
    const couponLeft =
      coupon.max_redemptions == null ? Infinity : coupon.max_redemptions - coupon.times_redeemed;
    const total = sharing.reduce((sum, [, limit]) => sum + limit, 0);
    if (total > couponLeft)
      for (const [item] of sharing)
        item.warnings.push(
          issue(
            "shared_redemption_limit",
            `The coupon's ${coupon.max_redemptions} redemptions (${couponLeft} left) are shared by its promotion codes; Creem can't share a limit, so each of their discounts has its own, and together they can be redeemed ${Number.isFinite(total) ? `${total} times` : "without limit"}.`,
          ),
        );
  }
  // Promotion codes of a coupon Stripe didn't return.
  const couponIds = new Set(objects.coupons.map((c) => c.id));
  for (const code of objects.promotionCodes)
    if (!couponIds.has(couponIdOf(code))) {
      const item = newItem({
        kind: "discount",
        key: code.id,
        name: code.code,
        source: { type: "promotion_code", id: code.id, coupon_id: couponIdOf(code) },
        action: "skip",
        reason: issue("coupon_not_found", `Stripe returned no coupon ${couponIdOf(code)}.`),
      });
      discountItems.push(item);
      if (!discountCollides(item)) stillRedeemable(item);
    }
  // Keyed Creem discounts whose promotion code is gone still redeem.
  for (const d of creemCatalog.discounts) {
    const key = d.externalId ?? "";
    if (!key.startsWith("promo_") || d.status !== "active") continue;
    if (discountItems.some((i) => i.key === key)) continue;
    const item = newItem({
      kind: "discount",
      key,
      name: d.code,
      source: { type: "promotion_code", id: key },
      action: "skip",
      reason: issue("promotion_code_not_found", `Stripe has no promotion code ${key}.`),
    });
    discountItems.push(item);
    stillRedeemable(item);
  }
  // A coupon's own discount, from a run before the coupon got promotion codes. A deleted
  // coupon's discount can't be told from the merchant's: coupon ids have no prefix.
  for (const coupon of objects.coupons) {
    if (!codesOf.has(coupon.id) || discountItems.some((i) => i.key === coupon.id)) continue;
    const item = newItem({
      kind: "discount",
      key: coupon.id,
      name: coupon.name ?? coupon.id,
      source: { type: "coupon", id: coupon.id },
      action: "skip",
      reason: issue(
        "coupon_has_promotion_codes",
        "The coupon has promotion codes now, and each of them is a discount of its own.",
      ),
    });
    stillRedeemable(item);
    if (item.creem_id) discountItems.push(item);
  }

  adoption.finish();
  keyMoves.finish();
  const items = [...meterItems, ...productItems, ...groupItems, ...discountItems];
  const notMigrated: MigrationReport["not_migrated"] = NOT_MIGRATED.map(
    ([kind, code, message]) => ({ kind, reason: issue(code, message) }),
  );
  const endpoints = objects.webhookEndpoints;
  const counted =
    endpoints === null
      ? "Webhook endpoints are"
      : endpoints === 0
        ? "The account has no webhook endpoint; webhooks are"
        : endpoints === 1
          ? "The account's webhook endpoint is"
          : `The account's ${endpoints} webhook endpoints are`;
  notMigrated.push({
    kind: "webhooks",
    reason: issue(
      "not_catalog",
      `${counted} not migrated: they are not catalog data. Add your endpoint in Creem and handle Creem's events.`,
    ),
  });
  const report: MigrationReport = {
    schema: MIGRATION_REPORT_SCHEMA,
    version: MIGRATION_REPORT_VERSION,
    source: {
      provider: "stripe",
      store_id: objects.account.id,
      store_name: objects.account.name,
      // Unknown when the key may not read the account.
      currency: objects.account.currency || null,
    },
    mode: "plan",
    summary: summarize(items),
    items,
    proposals: [...adoption.proposals, ...keyMoves.proposals],
    not_migrated: notMigrated,
    fetch_failures: [],
  };
  // A product whose billing period changes leaves every stored repeating discount first.
  return guardPeriodChanges(
    {
      requests: [
        ...removals,
        ...adoptions,
        ...meterRequests,
        ...productRequests,
        ...groupRequests,
        ...discountRequests,
      ],
      report,
      answerErrors: [...adoption.answerErrors, ...keyMoves.answerErrors],
      productGroupOf: Object.fromEntries(
        creemCatalog.productGroups.flatMap((g) =>
          g.products.map((p) => [p.id, { id: g.id, externalId: g.externalId }]),
        ),
      ),
    },
    creemCatalog,
  );
}
