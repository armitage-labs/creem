import type { DiscountEntity, ProductEntity } from "creem/models/components";
import { FULL_DISCOUNT_CYCLES } from "./billing";
import type { MigrationRequest } from "./plan";
import type { MigrationError, MigrationItem, MigrationReport } from "./report";
import { newItem, summarize } from "./report";

/** A billing period as the migrators write it, or as Creem stores it. */
interface Billing {
  billingType?: string | null;
  billingPeriod?: string | null;
  recurringInterval?: string | null;
  recurringIntervalCount?: number | null;
}

const PRESETS: Record<string, [string, number]> = {
  "every-day": ["day", 1],
  "every-month": ["month", 1],
  "every-three-months": ["month", 3],
  "every-six-months": ["month", 6],
  "every-year": ["month", 12],
};

/**
 * A billing period, comparable across presets and `custom`: `onetime`, or
 * `<unit>:<count>` with years in months (`every-year` and `custom` 12 months
 * are the same period). `undefined` when the body doesn't name a billing type.
 */
export function billingPeriodKey(billing: Billing): string | undefined {
  if (!billing.billingType) return undefined;
  if (billing.billingType !== "recurring") return "onetime";
  const period = billing.billingPeriod ?? "custom";
  const [unit, count] =
    period === "custom"
      ? [billing.recurringInterval ?? "", billing.recurringIntervalCount ?? 1]
      : (PRESETS[period] ?? [period, 1]);
  return unit === "year" ? `month:${12 * count}` : `${unit}:${count}`;
}

type ProductWrite = Extract<
  MigrationRequest,
  { type: "upsert_product" | "update_product" | "adopt_product" }
>;
type Removal = Extract<MigrationRequest, { type: "detach_discount_products" }>;
type DiscountWrite = Extract<
  MigrationRequest,
  { type: "upsert_discount" | "update_discount" | "adopt_discount" }
>;

const isProductWrite = (r: MigrationRequest): r is ProductWrite =>
  r.type === "upsert_product" || r.type === "update_product" || r.type === "adopt_product";

const bodyOf = (write: ProductWrite): Billing =>
  write.type === "upsert_product"
    ? write.request.createProductRequestEntity
    : write.request.updateProductRequestEntity;

/**
 * The billing period a write leaves on a stored product: the stored fields with
 * the written ones over them (an update may send only `billingPeriod`).
 */
const effective = (stored: Billing, written: Billing): Billing => ({
  billingType: written.billingType ?? stored.billingType,
  billingPeriod: written.billingPeriod ?? stored.billingPeriod,
  recurringInterval: written.recurringInterval ?? stored.recurringInterval,
  recurringIntervalCount: written.recurringIntervalCount ?? stored.recurringIntervalCount,
});

/** The plan's write of a stored discount: a PATCH by its id, or an upsert by its key. */
const writeOf = (requests: MigrationRequest[], discount: DiscountEntity) =>
  requests.find(
    (r): r is DiscountWrite =>
      (r.type === "upsert_discount" &&
        discount.externalId != null &&
        r.request.createDiscountRequestEntity.externalId === discount.externalId) ||
      ((r.type === "update_discount" || r.type === "adopt_discount") &&
        r.request.id === discount.id),
  );

/**
 * Whether a discount write gives the discount other products and leaves out
 * the product with Creem id `id` (key `key`): written, the discount no longer
 * lists it. A write that doesn't name the products leaves them as they are.
 */
function movesOff(write: DiscountWrite | undefined, id: string, key: string): boolean {
  if (!write) return false;
  const body =
    write.type === "upsert_discount"
      ? write.request.createDiscountRequestEntity
      : write.request.updateDiscountRequestEntity;
  if (body.appliesToProducts === undefined && body.appliesToProductExternalIds === undefined)
    return false;
  const ids = body.appliesToProducts ?? [];
  const keys = body.appliesToProductExternalIds ?? [];
  return ids.length + keys.length > 0 && !ids.includes(id) && !keys.includes(key);
}

const listed = (keys: string[]) => keys.join(", ");
const discountName = (d: DiscountEntity) => `${d.code} (${d.id})`;

/**
 * Creem counts a repeating discount in billing cycles, so a product whose
 * billing period changes while a stored repeating discount lists it would
 * carry the stored count over the new period (12 monthly cycles become 12
 * years). This guard runs on a migrator's finished plan, against the Creem
 * catalog the plan was made from, whatever the source does with the discount
 * (maps it, skips it, or no longer has it):
 *
 * - Every product write whose billing period differs from the stored product's
 *   (an update, also one that sends only some billing fields, a keyed upsert of
 *   a stored product, or the PATCH of an adoption, resolved to the stored
 *   Creem product) leaves each stored repeating discount that lists it first:
 *   a `detach_discount_products` request, which the write names in
 *   `dependsOn`, so the writer holds it when the removal isn't written. The
 *   plan's own removal for that discount is kept, products and all; the guard
 *   adds its products to it.
 * - Creem refuses a discount without products: when the products a discount
 *   would lose are all it keeps after the plan's own removal, the guard takes
 *   none of them off, and their writes fail in the plan
 *   (`discount_last_product`, also with `--force`), with a hint naming the
 *   discount. A product the plan's own removal takes off is never held. When
 *   the plan's own update of the discount moves it to other products, that
 *   update no longer waits for the held product, and the hint says to run once
 *   with `--force` (the discount moves) and then again (the period is written).
 * - A stored 100% discount of Creem's maximum length (`FULL_DISCOUNT_CYCLES`,
 *   which stands for 100% off forever) is left alone while its changing
 *   products are billed in months or years (1200 cycles are then 100 years or
 *   more). Any other percentage of that length, and one on products billed in
 *   days, weeks or once, is guarded like every count.
 * - A discount the plan has no item for (no longer in the source, or made in
 *   Creem) gets one, under a key no other item has, and a skipped one becomes
 *   an update: the run changes it. Discounts and their items are matched by
 *   Creem id, never by a key another discount's id could equal.
 *
 * A later write of the discount may put a product back when the new count fits
 * its new period. Pure: returns a new plan and changes neither input.
 */
export function guardPeriodChanges<
  P extends { requests: MigrationRequest[]; report: MigrationReport },
>(plan: P, catalog: { products: ProductEntity[]; discounts: DiscountEntity[] }): P {
  const next = structuredClone(plan);
  const productById = new Map(catalog.products.map((p) => [p.id, p] as const));
  const productByKey = new Map(
    catalog.products.filter((p) => p.externalId).map((p) => [p.externalId as string, p] as const),
  );
  /** Product writes that change a stored product's billing period, by Creem id. */
  const changing = new Map<string, ProductWrite>();
  for (const request of next.requests) {
    if (!isProductWrite(request)) continue;
    const stored =
      request.type === "upsert_product"
        ? productByKey.get(request.key)
        : productById.get(request.request.id);
    if (!stored) continue;
    const after = billingPeriodKey(effective(stored, bodyOf(request)));
    if (after !== undefined && after !== billingPeriodKey(stored)) changing.set(stored.id, request);
  }
  // 100% off for Creem's maximum length stands for "forever" (100% off forever,
  // which Creem refuses) while every changing product on it is billed in months
  // or years: 1200 cycles are then 100 years or more, and no period change makes
  // it looser. Billed in days or weeks, or once, it's a count like the rest.
  const inMonths = (id: string) => {
    const stored = productById.get(id);
    return stored !== undefined && (billingPeriodKey(stored) ?? "").startsWith("month:");
  };
  const forever = (d: DiscountEntity) =>
    d.type === "percentage" &&
    d.percentage === 100 &&
    (d.durationInMonths ?? 1) >= FULL_DISCOUNT_CYCLES &&
    (d.appliesToProducts ?? []).filter((id) => changing.has(id)).every(inMonths);
  const holding = catalog.discounts.filter(
    (d) =>
      d.duration === "repeating" &&
      !forever(d) &&
      (d.appliesToProducts ?? []).some((id) => changing.has(id)),
  );
  if (!holding.length) return next;

  /** The plan's own removal for a discount. */
  const ownRemoval = (discount: DiscountEntity) =>
    next.requests.find(
      (r): r is Removal => r.type === "detach_discount_products" && r.request.id === discount.id,
    );
  /** The products a discount keeps after the plan's own removal. */
  const keeps = (discount: DiscountEntity) => {
    const on = discount.appliesToProducts ?? [];
    return ownRemoval(discount)?.request.updateDiscountRequestEntity.appliesToProducts ?? on;
  };
  /** Of those, the ones whose period changes and that aren't held. */
  const leaving = (discount: DiscountEntity) =>
    keeps(discount).filter((id) => changing.has(id) && !held.has(id));

  // A discount that would be left with no products keeps the ones whose period
  // changes, and their writes are held. Smaller discounts first: a product held
  // there stays on the larger ones, which then keep a product.
  const held = new Map<string, DiscountEntity[]>();
  for (const discount of [...holding].sort((a, b) => keeps(a).length - keeps(b).length)) {
    const off = leaving(discount);
    if (!off.length || off.length < keeps(discount).length) continue;
    for (const id of off) held.set(id, [...(held.get(id) ?? []), discount]);
  }

  const items = next.report.items;
  const productItem = (key: string) => items.find((i) => i.kind === "product" && i.key === key);
  for (const [id, discounts] of held) {
    const write = changing.get(id)!;
    next.requests.splice(next.requests.indexOf(write), 1);
    // The plan's own update of a discount may move it to other products: its
    // count no longer depends on the held product, and once it is written the
    // product isn't the discount's last one any more.
    const moving = discounts.filter((d) => {
      const own = writeOf(next.requests, d);
      if (!movesOff(own, id, write.key)) return false;
      if (own!.dependsOn) own!.dependsOn = own!.dependsOn.filter((key) => key !== write.key);
      return true;
    });
    const item = productItem(write.key);
    if (!item) continue;
    item.status = "failed";
    item.error = lastProduct(discounts, moving);
  }

  const taken = new Set([
    ...items.map((i) => i.key),
    ...next.requests.map((r) => r.key),
    ...catalog.discounts.flatMap((d) => d.externalId ?? []),
    ...catalog.products.flatMap((p) => p.externalId ?? []),
  ]);
  const added: Removal[] = [];
  for (const discount of holding) {
    const on = discount.appliesToProducts ?? [];
    const off = leaving(discount);
    let removal = ownRemoval(discount);
    if (off.length) {
      const keys = off.map((id) => changing.get(id)!.key);
      if (removal) {
        const body = removal.request.updateDiscountRequestEntity;
        body.appliesToProducts = keeps(discount).filter((id) => !off.includes(id));
        removal.removed = [...new Set([...removal.removed, ...keys])];
      } else {
        const item = discountItem(items, discount, keys, taken);
        removal = {
          type: "detach_discount_products",
          key: item.key,
          request: {
            id: discount.id,
            updateDiscountRequestEntity: {
              appliesToProducts: on.filter((id) => !off.includes(id)),
            },
          },
          removed: keys,
        };
        added.push(removal);
      }
    }
    if (!removal) continue;
    // Every write whose period changes waits for the removal, also the ones the
    // plan's own removal takes off.
    for (const id of on) {
      if (!changing.has(id) || held.has(id)) continue;
      const write = changing.get(id)!;
      write.dependsOn = [...new Set([...(write.dependsOn ?? []), removal.key])];
    }
  }
  // Removals run before any product write: after the meters and the plan's own.
  const at = next.requests.findIndex(
    (r) => r.type !== "upsert_meter" && r.type !== "detach_discount_products",
  );
  next.requests.splice(at < 0 ? next.requests.length : at, 0, ...added);
  next.report.summary = summarize(items);
  return next;
}

/**
 * The plan's item of a stored discount the guard takes products off, found by
 * Creem id (an adoption, or a proposal still waiting for its answer) or by the
 * discount's own key. Without one it gets one, under its key, or, unkeyed,
 * under its id when no other item, request or stored object has that key; a
 * skipped one becomes an update, its reason a warning.
 */
function discountItem(
  items: MigrationItem[],
  discount: DiscountEntity,
  keys: string[],
  taken: Set<string>,
): MigrationItem {
  const discounts = items.filter((i) => i.kind === "discount");
  const found =
    discounts.find((i) => i.adopted_from === discount.id) ??
    (discount.externalId ? discounts.find((i) => i.key === discount.externalId) : undefined) ??
    // By Creem id only for an adoption still waiting for its answer: a skipped
    // source discount can name the merchant's discount it collides with.
    discounts.find((i) => i.creem_id === discount.id && i.reason?.code === "adoption_unconfirmed");
  // A failed item (a key two source objects share) stays failed: the removal
  // only takes products off, the rest of the discount isn't written.
  if (found && (found.action !== "skip" || found.status === "failed")) return found;
  const warning = {
    code: "discount_products_removed",
    message: `Creem counts a repeating discount in billing cycles (this one lasts ${discount.durationInMonths ?? 1}), and the billing period of ${listed(keys)} changes in this run, so ${keys.length === 1 ? "it leaves" : "they leave"} the discount first: the stored count would no longer fit. Add ${keys.length === 1 ? "it" : "them"} back in Creem if the discount should apply.`,
  };
  const item =
    found ??
    newItem({
      kind: "discount",
      // Its own key, or for an unkeyed one its id, unless that is taken.
      key: discount.externalId ?? unusedKey(discount.id, taken),
      name: discount.code,
      source: { type: "creem_discount", id: discount.id },
      action: "skip",
    });

  if (!found) items.push(item);
  if (item.reason) item.warnings.push(item.reason);
  Object.assign(item, {
    action: "update",
    status: "pending",
    creem_id: discount.id,
    changes: ["applies_to_products"],
    reason: null,
  });
  item.warnings.push(warning);
  return item;
}

/** `base`, or `base#2`, `base#3`, … when an item, request or stored object already has it. */
function unusedKey(base: string, taken: Set<string>): string {
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}#${n}`;
  taken.add(key);
  return key;
}

/**
 * The error of a product write held because it is the last product on a
 * repeating discount. `moving` are the discounts this run's own update moves
 * to other products: a run with `--force` writes that update, and the run
 * after it can write the product's new period.
 */
function lastProduct(discounts: DiscountEntity[], moving: DiscountEntity[]): MigrationError {
  const names = (list: DiscountEntity[]) =>
    `${list.length === 1 ? "discount" : "discounts"} ${list.map(discountName).join(", ")}`;
  const them = (list: DiscountEntity[]) => (list.length === 1 ? "it" : "them");
  const stuck = discounts.filter((d) => !moving.includes(d));
  const add = stuck.length
    ? `Add another product to ${names(stuck)} in Creem, or change or delete ${them(stuck)} there`
    : "";
  const force = moving.length
    ? `run the migration once with \`--force\`: it moves ${names(moving)} to ${moving.length === 1 ? "its" : "their"} new products, which leave this product out. Then run it again to write the product's new billing period.`
    : "";
  return {
    code: "discount_last_product",
    message: `Its billing period changes, and it is the last product on the repeating ${names(discounts)} in Creem: Creem counts ${them(discounts)} in billing cycles, so the stored count would no longer fit, and Creem refuses a discount without products. The product is not written.`,
    status: null,
    hint: !force
      ? `${add}, then run the migration again.`
      : add
        ? `${add}, and ${force}`
        : `${force.charAt(0).toUpperCase()}${force.slice(1)}`,
  };
}
