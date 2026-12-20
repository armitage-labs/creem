import type { DiscountEntity, ProductEntity, ProductGroupEntity } from "creem/models/components";
import type {
  CreateDiscountRequest,
  CreateProductRequest,
  UpdateDiscountRequest,
} from "creem/models/operations";
import { billing, FULL_DISCOUNT_CYCLES } from "../billing";
import type { CreemCatalog } from "../catalog";
import { htmlToText } from "../lemon-squeezy/map";
import { periodDays } from "../paddle/map";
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
import type {
  GumroadObjects,
  GumroadOfferCode,
  GumroadProduct,
  GumroadVariant,
  GumroadVariantOption,
} from "./source";

type ProductBody = CreateProductRequest["createProductRequestEntity"];
type Feature = NonNullable<ProductBody["features"]>[number];
type DiscountBody = CreateDiscountRequest["createDiscountRequestEntity"];

export interface FromGumroadOptions {
  now?: Date;
  /** Answers to adoption proposals by id (`adopt:<key>`): a Creem id, or `new`. */
  adoption?: Record<string, string>;
  /** Write unpublished Gumroad products as archived Creem products instead of skipping them. */
  includeArchived?: boolean;
  /**
   * Apply offer codes to memberships too, discounting every renewal. Gumroad's
   * API doesn't answer how many payments a code discounts, so by default the
   * codes leave the memberships out.
   */
  includeMembershipCodes?: boolean;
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
/**
 * A variant option's Creem product (`gumroad_variant_<id>`), or one recurrence
 * of a membership tier (`gumroad_variant_<id>.<recurrence>`, e.g. `.monthly`).
 * The encoded id writes `.` only before two uppercase hex digits, and every
 * recurrence starts with a lowercase letter, so the key stays reversible.
 */
export const variantKey = (id: string, recurrence?: string) =>
  `gumroad_variant_${encodeGumroadId(id)}${recurrence ? `.${recurrence}` : ""}`;

const NOT_MIGRATED: [string, string][] = [
  ["customers", "Customers are not migrated: the migrator reads no customers."],
  ["subscriptions", "Subscriptions are not migrated; move subscribers as the guide describes."],
  ["sales", "Sales are not migrated; export them from Gumroad."],
  ["license_keys", "License keys already issued in Gumroad are not migrated."],
  ["workflows", "Workflows and their emails are not migrated; set up emails in Creem."],
  ["webhooks", "Webhooks (resource subscriptions) are not migrated; add your endpoint in Creem."],
];

/** Gumroad's membership recurrences as Creem billing periods, in Gumroad's order. */
const RECURRENCES: Record<string, [string, number]> = {
  monthly: ["month", 1],
  quarterly: ["month", 3],
  biannually: ["month", 6],
  yearly: ["year", 1],
  every_two_years: ["month", 24],
};
/** A recurrence as a product name shows it. */
const RECURRENCE_NAMES: Record<string, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  biannually: "Every 6 months",
  yearly: "Yearly",
  every_two_years: "Every 2 years",
};

const DISCOUNT_CODE_MAX = 14;

/**
 * The node types Gumroad looks into for file embeds (`RichContent`'s
 * `FILE_EMBED_CONTAINER_NODE_TYPES`); a `fileEmbed` anywhere else gives buyers no file.
 */
const FILE_EMBED_CONTAINERS = new Set([
  "fileEmbedGroup",
  "orderedList",
  "bulletList",
  "listItem",
  "blockquote",
]);

/**
 * The ids of the files rich content pages embed, in order and once each, as
 * Gumroad finds them (`RichContent#embedded_product_file_ids_in_order`): each
 * page's top-level `fileEmbed` nodes and those nested in a `fileEmbedGroup`, a
 * list or a quote. The id is the file's id in GET /products/:id `files`.
 */
export function embeddedFileIds(
  pages: { description?: { content?: unknown[] } | null }[],
): string[] {
  const ids: string[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const { type, attrs, content } = node as {
      type?: unknown;
      attrs?: { id?: unknown };
      content?: unknown;
    };
    if (type === "fileEmbed") {
      if (typeof attrs?.id === "string" && attrs.id && !ids.includes(attrs.id)) ids.push(attrs.id);
      return;
    }
    if (typeof type === "string" && FILE_EMBED_CONTAINERS.has(type) && Array.isArray(content))
      content.forEach(visit);
  };
  for (const page of pages) for (const node of page.description?.content ?? []) visit(node);
  return ids;
}

/** A Creem product the plan makes from a Gumroad product, or why it is skipped. */
export interface MappedGumroadProduct {
  key: string;
  name: string;
  /** The Gumroad option or tier it is made from, by name. */
  option?: string;
  source: MigrationItem["source"];
  body?: ProductBody;
  skip?: MigrationIssue;
  warnings: MigrationIssue[];
}

const hasPrices = (prices: Record<string, number> | null | undefined) =>
  Object.keys(prices ?? {}).length > 0;
const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(", ");

/** Why a whole Gumroad product is skipped, known before its variants are read. */
function productGate(
  product: GumroadProduct,
  includeArchived: boolean,
): MigrationIssue | undefined {
  if (product.deleted) return issue("deleted", "The product is deleted in Gumroad.");
  if (!product.published && !includeArchived)
    return issue(
      "unpublished",
      "The product is unpublished in Gumroad (--include-archived writes it archived).",
    );
  if (product.bundle_products?.length)
    return issue("bundle_unsupported", "The product is a bundle; Creem has no bundles.");
  if (product.require_shipping)
    return issue("physical_unsupported", "The product is physical; Creem sells digital products.");
  if (product.is_in_preorder_state)
    return issue(
      "preorder_unsupported",
      "The product is a preorder that isn't released; run the migration again once it is.",
    );
  const categories = product.variants ?? [];
  if (categories.length > 1)
    return issue(
      "multiple_variant_categories",
      `The product has ${categories.length} variant categories; a Creem product has one price.`,
    );
  const currency = product.currency.toUpperCase();
  if (currency !== "USD" && currency !== "EUR")
    return issue(
      "currency_unsupported",
      `The product is priced in ${currency}; Creem prices are in USD or EUR, and the migrator converts no currency.`,
    );
  return undefined;
}

/**
 * Whether the source reads the product's variant ids from the Variants API: it
 * has a variant category or tiers, and nothing skips the whole product.
 */
export function variantsNeeded(product: GumroadProduct, includeArchived: boolean): boolean {
  return (
    !productGate(product, includeArchived) &&
    Boolean(product.variants?.length || product.is_tiered_membership)
  );
}

/**
 * The price fields of one Creem product, or why it is skipped: `amount` in
 * cents, billed every `recurrence` (one-time without one), pay what you want
 * from `amount` when `pwyw`. The rules of every Gumroad product, option and tier.
 */
function priceFields(
  product: GumroadProduct,
  price: { amount: number; recurrence?: string | null; pwyw: boolean; ppp: boolean },
  warnings: MigrationIssue[],
): { fields: Omit<ProductBody, "externalId" | "name" | "description"> } | { skip: MigrationIssue } {
  const skip = (code: string, message: string) => ({ skip: issue(code, message) });
  const { amount, recurrence, pwyw } = price;
  const fields: Omit<ProductBody, "externalId" | "name" | "description"> = {
    price: amount,
    // `productGate` skips every product not in USD or EUR.
    currency: product.currency.toUpperCase() as "USD" | "EUR",
    billingType: recurrence ? "recurring" : "onetime",
  };
  if (recurrence) {
    const [unit, count] = RECURRENCES[recurrence] ?? [];
    if (!unit)
      return skip(
        "billing_interval_unsupported",
        `Gumroad bills the membership "${recurrence}", which the migrator doesn't know.`,
      );
    if (amount === 0)
      return skip("free_recurring_unsupported", "Creem refuses a recurring product at price 0.");
    const period = billing(unit, count);
    if ("skip" in period) return period;
    Object.assign(fields, period);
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
    fields.payWhatYouWant = true;
  }
  if (amount !== 0 && amount < 100)
    return skip(
      "price_below_minimum",
      `Creem prices are 0 or at least 100 (one whole unit); this one is ${amount}.`,
    );
  if (!product.published) fields.status = "archived";
  if (price.ppp)
    warnings.push(
      issue(
        "ppp_prices_not_migrated",
        "Gumroad's purchasing power parity prices are not migrated: every buyer pays the base price.",
      ),
    );
  return { fields };
}

/**
 * Each option of the product's one variant category with its Gumroad variant:
 * the category by its title, the option by its name in that category. The
 * product list answers options without an id and the Variants API answers ids,
 * so a title or name missing on either side, or not unique, skips the product.
 */
function joinVariants(
  product: GumroadProduct,
):
  | { skip: MigrationIssue }
  | { pairs: { option: GumroadVariantOption; variant: GumroadVariant }[] } {
  const rule =
    "The migrator keys each Creem product by its Gumroad variant id, which it finds by the category's title and the option's name, and never guesses.";
  const missing = (what: string) => ({
    skip: issue(
      "variant_join_missing",
      `${what} ${rule} Make the names match in Gumroad and run the migration again, or create these products in Creem.`,
    ),
  });
  const ambiguous = (what: string) => ({
    skip: issue(
      "variant_join_ambiguous",
      `${what} ${rule} Give each a unique name in Gumroad and run the migration again, or create these products in Creem.`,
    ),
  });
  const read = product.variant_categories;
  if (!read)
    return {
      skip: issue(
        "variants_not_read",
        "The product's variant ids couldn't be read from Gumroad; run the migration again.",
      ),
    };
  const [category] = product.variants ?? [];
  if (!category)
    return missing("Gumroad's product list answers the tiered membership without its tiers.");
  const titled = read.filter((c) => c.title === category.title);
  if (titled.length > 1)
    return ambiguous(
      `Gumroad's Variants API answers ${titled.length} variant categories titled "${category.title}".`,
    );
  if (!titled.length)
    return missing(
      `Gumroad's Variants API answers no variant category titled "${category.title}".`,
    );
  const others = read.filter((c) => c !== titled[0]);
  if (others.length)
    return missing(
      `Gumroad's Variants API answers variant categories the product list doesn't: ${quoted(others.map((c) => c.title))}.`,
    );
  const { variants } = titled[0];
  const repeated = (names: string[]) => names.filter((n, i) => names.indexOf(n) !== i);
  const duplicates = [
    ...new Set([
      ...repeated(category.options.map((o) => o.name)),
      ...repeated(variants.map((v) => v.name)),
    ]),
  ];
  if (duplicates.length)
    return ambiguous(
      `The category "${category.title}" has more than one option named ${quoted(duplicates)}.`,
    );
  const unread = category.options.filter((o) => !variants.some((v) => v.name === o.name));
  const unlisted = variants.filter((v) => !category.options.some((o) => o.name === v.name));
  if (unread.length || unlisted.length)
    return missing(
      [
        unread.length
          ? `Gumroad's Variants API answers no variant named ${quoted(unread.map((o) => o.name))} in "${category.title}".`
          : "",
        unlisted.length
          ? `Gumroad's product list answers no option named ${quoted(unlisted.map((v) => v.name))} in "${category.title}".`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  if (!category.options.length) return missing(`The category "${category.title}" has no options.`);
  return {
    pairs: category.options.map((option) => ({
      option,
      variant: variants.find((v) => v.name === option.name)!,
    })),
  };
}

/**
 * A Gumroad product as Creem product bodies, or why it is skipped as a whole.
 * Pure and without the Creem catalog, so the source reads files only for
 * products the plan writes.
 *
 * - Without variants: one Creem product, keyed by the product id.
 * - With one variant category: one Creem product per option, keyed by its
 *   variant id, at the base price plus the option's price difference.
 * - A tiered membership: one recurring Creem product per tier and recurrence
 *   the tier has a price for, keyed by the variant id and the recurrence.
 *
 * Products made from one Gumroad product are named `<product> - <option>` (and
 * ` - <recurrence>` for a tier) when it makes two or more, as for Lemon Squeezy
 * variants and Polar prices.
 */
export function mapProduct(
  product: GumroadProduct,
  includeArchived: boolean,
): { skip: MigrationIssue } | { products: MappedGumroadProduct[] } {
  const gate = productGate(product, includeArchived);
  if (gate) return { skip: gate };
  const description = htmlToText(product.description) || product.name;
  const make = (
    key: string,
    label: string,
    source: MigrationItem["source"],
    price: Parameters<typeof priceFields>[1],
    limits: { of: string; count: number | null | undefined }[],
    option?: string,
  ): MappedGumroadProduct & { label: string } => {
    const warnings: MigrationIssue[] = [];
    const priced = priceFields(product, price, warnings);
    if ("skip" in priced)
      return { key, label, name: product.name, option, source, skip: priced.skip, warnings: [] };
    if (product.custom_fields?.length)
      warnings.push(
        issue(
          "custom_fields_not_migrated",
          "The checkout custom fields are not migrated; add them in Creem.",
        ),
      );
    for (const limit of limits)
      if (limit.count != null)
        warnings.push(
          issue(
            "purchase_limit_not_migrated",
            `Gumroad limits the ${limit.of} to ${limit.count} sales; Creem has no such limit.`,
          ),
        );
    if (product.thumbnail_url || product.covers?.length)
      warnings.push(
        issue("image_not_migrated", "The product images are not migrated; add them in Creem."),
      );
    return {
      key,
      label,
      name: product.name,
      option,
      source,
      body: { externalId: key, name: product.name, description, ...priced.fields },
      warnings,
    };
  };
  const productLimit = { of: "product", count: product.max_purchase_count };
  if (!product.variants?.length && !product.is_tiered_membership)
    return {
      products: [
        make(
          productKey(product.id),
          product.name,
          { type: "product", id: product.id },
          {
            amount: product.price,
            recurrence: product.subscription_duration,
            pwyw: Boolean(product.customizable_price),
            ppp: hasPrices(product.purchasing_power_parity_prices),
          },
          [productLimit],
        ),
      ],
    };
  const joined = joinVariants(product);
  if ("skip" in joined) return joined;
  const made: (MappedGumroadProduct & { label: string })[] = [];
  for (const { option, variant } of joined.pairs) {
    const source = { type: "variant", id: variant.id, product_id: product.id };
    const limits = [productLimit, { of: "variant", count: variant.max_purchase_count }];
    if (!product.is_tiered_membership) {
      made.push(
        make(
          variantKey(variant.id),
          option.name,
          source,
          {
            amount:
              product.price + (option.price_difference ?? variant.price_difference_cents ?? 0),
            recurrence: product.subscription_duration,
            // Outside tiered memberships, Gumroad decides by the product's own
            // setting (`Purchase#customizable_price?`), whatever the option answers.
            pwyw: Boolean(product.customizable_price),
            ppp:
              hasPrices(option.purchasing_power_parity_prices) ||
              hasPrices(product.purchasing_power_parity_prices),
          },
          limits,
          option.name,
        ),
      );
      continue;
    }
    const prices = option.recurrence_prices ?? {};
    const unknown = Object.keys(prices).filter((r) => !(r in RECURRENCES));
    if (unknown.length)
      return {
        skip: issue(
          "billing_interval_unsupported",
          `Gumroad bills the tier "${option.name}" ${quoted(unknown)}, which the migrator doesn't know.`,
        ),
      };
    const recurrences = Object.keys(RECURRENCES).filter((r) => prices[r]);
    if (!recurrences.length)
      made.push({
        key: variantKey(variant.id),
        label: option.name,
        name: product.name,
        option: option.name,
        source,
        skip: issue(
          "tier_prices_missing",
          `Gumroad answers no price for the tier "${option.name}".`,
        ),
        warnings: [],
      });
    for (const recurrence of recurrences)
      made.push(
        make(
          variantKey(variant.id, recurrence),
          `${option.name} - ${RECURRENCE_NAMES[recurrence]}`,
          source,
          {
            amount: prices[recurrence].price_cents,
            recurrence,
            pwyw: Boolean(option.is_pay_what_you_want),
            ppp: hasPrices(prices[recurrence].purchasing_power_parity_prices),
          },
          limits,
          option.name,
        ),
      );
  }
  // As for Lemon Squeezy: the option's name is added when the product makes
  // two or more Creem products (the migrated ones, for a migrated one).
  const migrated = made.filter((m) => m.body).length;
  return {
    products: made.map(({ label, ...m }) => {
      if ((m.body ? migrated : made.length) > 1) m.name = `${product.name} - ${label}`;
      if (m.body) m.body.name = m.name;
      return m;
    }),
  };
}

/**
 * Why the plan skips a product, before it reads the product's files: its own
 * reason, or the first one when none of the Creem products made from it is written.
 */
export function productSkip(
  product: GumroadProduct,
  includeArchived: boolean,
): MigrationIssue | undefined {
  const mapped = mapProduct(product, includeArchived);
  if ("skip" in mapped) return mapped.skip;
  return mapped.products.some((p) => p.body) ? undefined : mapped.products[0]?.skip;
}

/** A Creem product the plan writes, by the Gumroad product it is made from. */
interface MigratedProduct {
  key: string;
  currency: string;
  body: ProductBody;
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
 * the item. `migrated` are the migrated Creem products by Gumroad product id
 * (every option and tier of a product with variants); `productIds` the
 * products under whose list the code appeared, which for a universal code are
 * the ones it applies to. Gumroad's API doesn't answer how many membership
 * payments a code discounts, so memberships are left out unless
 * `includeMembershipCodes`, and then discounted on every renewal.
 */
function planDiscount(
  code: GumroadOfferCode,
  productIds: string[],
  migrated: Map<string, MigratedProduct[]>,
  options: { now: Date; includeMembershipCodes: boolean },
  item: MigrationItem,
): (DiscountBody & { code: string }) | undefined {
  const { now } = options;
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
  // A product's list holds its own codes and the universal ones that apply to
  // it, so a universal code's products leave out those the seller excluded.
  const inScope = productIds.flatMap((id) => migrated.get(id) ?? []);
  const inCurrency = inScope.filter((p) => !currency || p.currency === currency);
  const memberships = inCurrency.filter((p) => p.body.billingType === "recurring");
  const applies = (
    options.includeMembershipCodes
      ? inCurrency
      : inCurrency.filter((p) => p.body.billingType !== "recurring")
  ).map((p) => p.key);
  const missing = productIds.filter((id) => !migrated.has(id));
  if (!applies.length)
    return memberships.length
      ? skip(
          "discount_memberships_only",
          "The code's migrated products are memberships, and Gumroad's API doesn't answer how many payments it discounts. Pass --include-membership-codes to apply it to every renewal, or create it in Creem.",
        )
      : skip(
          "discount_products_not_migrated",
          inScope.length
            ? `None of the code's migrated products is in ${currency}, and Creem converts no amount.`
            : "None of the code's products is migrated.",
        );
  if (code.universal)
    item.warnings.push(
      issue(
        "applies_to_migrated_products",
        `Gumroad applies the code to every product the seller didn't exclude, also to later ones; in Creem it applies to the ${applies.length} migrated products it covers. Add new products to it in Creem.`,
      ),
    );
  else if (missing.length)
    item.warnings.push(
      issue(
        "discount_products_partially_migrated",
        `The code applies only to the migrated products; not migrated: ${missing.join(", ")}.`,
      ),
    );
  if (inCurrency.length < inScope.length)
    item.warnings.push(
      issue(
        "discount_currency_products_excluded",
        `A fixed discount is in one currency: it leaves out the migrated products not in ${currency}.`,
      ),
    );
  if (memberships.length && !options.includeMembershipCodes)
    item.warnings.push(
      issue(
        "discount_memberships_excluded",
        `Gumroad's API doesn't answer how many membership payments the code discounts, so it leaves out the code's ${memberships.length} migrated membership products. Pass --include-membership-codes to apply it to every renewal, or add them in Creem.`,
      ),
    );
  else if (memberships.length)
    item.warnings.push(
      issue(
        "discount_duration_assumed",
        "Gumroad's API doesn't answer how many membership payments the code discounts. It applies forever, to every renewal, so no buyer pays more than in Gumroad; check its duration in Creem.",
      ),
    );
  item.warnings.push(
    issue(
      "discount_limits_unknown",
      "Gumroad's API doesn't answer whether the code is limited to certain options, to new or existing customers, or to a minimum quantity; the Creem discount has none of these limits. Check the code in Gumroad.",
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
 * product without variants, per option of a product with one variant
 * category, and per tier and recurrence of a tiered membership; one product
 * group per Gumroad product that makes two or more recurring Creem products;
 * one file feature per uploaded file, on every Creem product made from its
 * product; and one discount per offer code, on the one-time products it
 * applies to (and its memberships with `includeMembershipCodes`). Every object is keyed by its
 * Gumroad id and sent whole as a keyed upsert; Creem's dry run says which
 * fields an update changes, or that it is unchanged.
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
  const groupsByKey = byKey<ProductGroupEntity>(creemCatalog.productGroups);
  const requests: MigrationRequest[] = [];
  const uploads: MigrationRequest[] = [];
  const productItems: MigrationItem[] = [];
  const groupItems: MigrationItem[] = [];
  const discountItems: MigrationItem[] = [];
  const fileItems = new Map<string, MigrationItem>();
  /** The migrated Creem products, by Gumroad product id. */
  const migrated = new Map<string, MigratedProduct[]>();

  /**
   * The ids of the files Gumroad gives the buyers of a Creem product made from
   * `product` (from its option or tier `option`), as
   * `UrlRedirect#alive_product_files` finds them: the files the buyer's pages
   * embed, or every file of the product when its pages embed none. With content
   * per option, an option whose pages embed no file gets none, with a warning:
   * Gumroad then gives the option's own files, which its API doesn't answer.
   */
  const deliveredFiles = (
    product: GumroadProduct,
    option: string | undefined,
    warnings: MigrationIssue[],
  ): Set<string> => {
    const detail = objects.details[product.id];
    if (!detail) return new Set();
    const known = new Set(detail.files.map((f) => f.id));
    if (detail.optionEmbeds && option !== undefined) {
      const ids = (detail.optionEmbeds[option] ?? []).filter((id) => known.has(id));
      if (!ids.length && known.size)
        warnings.push(
          issue(
            "option_files_unknown",
            `In Gumroad, buyers of "${option}" get the files its own content embeds, and it embeds none of the product's files. The migrator doesn't guess which files they get, so the product gets none; attach them in Creem.`,
          ),
        );
      return new Set(ids);
    }
    const ids = detail.embedded.filter((id) => known.has(id));
    return ids.length ? new Set(ids) : known;
  };

  /**
   * The Creem file each uploaded Gumroad file of a product is, for every Creem
   * product made from it (`existing` are the stored ones): a stored file with
   * the same name and SHA-256 in any of them is kept; any other is uploaded
   * once from the downloaded copy in the real run. `id` is unset when there is
   * none to attach. A file no buyer gets (`delivered` holds the others) is
   * reported and not copied.
   */
  const planFiles = (
    product: GumroadProduct,
    existing: (ProductEntity | undefined)[],
    delivered: Set<string>,
  ): { fileId: string; key: string; name: string; id?: string }[] => {
    const planned: { fileId: string; key: string; name: string; id?: string }[] = [];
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
      if (!delivered.has(file.id)) {
        item.reason = issue(
          "file_not_delivered",
          "Gumroad gives no buyer of a migrated product this file: their content embeds other files. It isn't copied.",
        );
        continue;
      }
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
      const digest = objects.fileDigests[file.id];
      const same =
        digest &&
        existing
          .flatMap((p) => p?.features ?? [])
          .filter((f) => f.type === "file" && f.externalId === key)
          .flatMap((f) => f.file?.files ?? [])
          .find((f) => f.fileName === name && f.sha256 === digest.sha256);
      let id: string | undefined;
      if (same) {
        id = same.id;
        Object.assign(item, { action: "unchanged", creem_id: same.id });
      } else if (digest) {
        id = `${UPLOAD_PREFIX}${key}`;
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
      planned.push({ fileId: file.id, key, name, id });
    }
    return planned;
  };

  /** One file feature per planned file, keyed by the file id, for one Creem product. */
  const fileFeatures = (
    planned: { key: string; name: string; id?: string }[],
    existing: ProductEntity | undefined,
    warnings: MigrationIssue[],
  ): Feature[] => {
    const features: Feature[] = [];
    for (const { key, name, id } of planned) {
      const stored = existing?.features?.find((f) => f.type === "file" && f.externalId === key);
      const files: { id: string }[] = id ? [{ id }] : [];
      // A stored file Gumroad no longer lists stays, so past buyers keep their download.
      for (const f of stored?.file?.files ?? [])
        if (f.id !== id) {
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
    const mapped = mapProduct(product, Boolean(options.includeArchived));
    if ("skip" in mapped) {
      productItems.push(
        newItem({
          kind: "product",
          key: productKey(product.id),
          name: product.name,
          source: { type: "product", id: product.id },
          action: "skip",
          reason: mapped.skip,
        }),
      );
      continue;
    }
    const writes: {
      item: MigrationItem;
      body: ProductBody;
      existing?: ProductEntity;
      files: Set<string>;
    }[] = [];
    for (const planned of mapped.products) {
      const { key, body } = planned;
      const item = newItem({
        kind: "product",
        key,
        name: planned.name,
        source: planned.source,
        action: "skip",
      });
      productItems.push(item);
      if (!body) {
        item.reason = planned.skip ?? null;
        continue;
      }
      item.warnings.push(...planned.warnings);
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
          .filter((p) => sameName(p.name, planned.name))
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
      writes.push({
        item,
        body,
        existing: found.existing,
        files: deliveredFiles(product, planned.option, item.warnings),
      });
    }
    if (!writes.length) continue;
    // Each Creem product gets the files its Gumroad buyers get; each file is uploaded once.
    const productFiles = planFiles(
      product,
      writes.map((w) => w.existing),
      new Set(writes.flatMap((w) => [...w.files])),
    );
    for (const { item, body, existing, files } of writes) {
      const { key } = item;
      const features = fileFeatures(
        productFiles.filter((f) => files.has(f.fileId)),
        existing,
        item.warnings,
      );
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
      migrated.set(product.id, [
        ...(migrated.get(product.id) ?? []),
        { key, currency: product.currency.toUpperCase(), body },
      ]);
      item.status = "pending";
      if (!existing) {
        item.action = "create";
        requests.push({
          type: "upsert_product",
          key,
          request: { createProductRequestEntity: body },
        });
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
        requests.push({
          type: "upsert_product",
          key,
          request: { createProductRequestEntity: body },
        });
    }
  }

  // A Creem product's key after this run: its own, or the one its adoption gives it.
  const keyOfProductId = new Map([
    ...creemCatalog.products
      .filter((p) => p.externalId)
      .map((p) => [p.id, p.externalId as string] as const),
    ...productItems
      .filter((i) => i.adopted_from && i.action !== "skip")
      .map((i) => [i.adopted_from as string, i.key] as const),
  ]);

  // The Creem product each adoption gives a key, by that key.
  const adoptedIdOfKey = new Map(
    productItems
      .filter((i) => i.adopted_from && i.action !== "skip")
      .map((i) => [i.key, i.adopted_from as string] as const),
  );

  // ---- product groups: two or more migrated recurring products of one Gumroad
  // product (its tiers and recurrences), keyed by the product, as for Lemon
  // Squeezy, Paddle and Polar.
  for (const product of objects.products) {
    const members = (migrated.get(product.id) ?? [])
      .filter(({ body }) => body.billingType === "recurring" && body.status !== "archived")
      .sort((a, b) => periodDays(a.body) - periodDays(b.body) || a.body.price! - b.body.price!)
      .map(({ key }) => key);
    if (members.length < 2) continue;
    const key = productKey(product.id);
    const existing = groupsByKey.get(key);
    const item = newItem({
      kind: "product_group",
      key,
      name: product.name,
      source: { type: "product", id: product.id },
      action: existing ? "update" : "create",
      status: "pending",
      creem_id: existing?.id ?? null,
      members,
    });
    groupItems.push(item);
    // Creem's group names have at least 3 characters (the API doesn't trim them).
    if (!existing && product.name.length < 3) {
      Object.assign(item, { action: "skip", status: null });
      item.reason = issue(
        "group_name_too_short",
        `Creem product group names have at least 3 characters; "${product.name}" has ${product.name.length}. Its products are migrated; group them in Creem.`,
      );
      continue;
    }
    // A stored member this run adopts is named by its id: it stays in the group
    // whether its adoption works or not. The members only grow: the API keeps
    // no record of which members the migrator added, so the merchant's other
    // members stay after these, by id. Creem's dry run says when it is unchanged.
    const storedIds = new Set(existing?.products.map((p) => p.id));
    const wanted = new Set(members);
    const others = (existing?.products ?? []).filter(
      (p) => !wanted.has(p.externalId ?? keyOfProductId.get(p.id) ?? ""),
    );
    requests.push({
      type: "upsert_product_group",
      key,
      request: {
        createProductGroupRequestEntity: {
          externalId: key,
          ...(existing ? {} : { name: product.name }),
          products: [
            ...members.map((externalId) => {
              const adopted = adoptedIdOfKey.get(externalId);
              return adopted && storedIds.has(adopted) ? { id: adopted } : { externalId };
            }),
            ...others.map((p) => ({ id: p.id })),
          ],
        },
      },
    });
  }

  // ---- discounts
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
    const body = planDiscount(
      code,
      productIds,
      migrated,
      {
        now: options.now ?? new Date(),
        includeMembershipCodes: Boolean(options.includeMembershipCodes),
      },
      item,
    );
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
  const items = [...productItems, ...groupItems, ...fileItems.values(), ...discountItems];
  const currencies = [...migrated.values()].flat().map((p) => p.currency);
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
