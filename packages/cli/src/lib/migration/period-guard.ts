import type { DiscountEntity, ProductEntity } from "creem/models/components";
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

const isProductWrite = (r: MigrationRequest): r is ProductWrite =>
  r.type === "upsert_product" || r.type === "update_product" || r.type === "adopt_product";

const bodyOf = (write: ProductWrite): Billing =>
  write.type === "upsert_product"
    ? write.request.createProductRequestEntity
    : write.request.updateProductRequestEntity;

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
 *   (an update, a keyed upsert of a stored product, or the PATCH of an
 *   adoption, resolved to the stored Creem product) leaves each stored
 *   repeating discount that lists it first: a `detach_discount_products`
 *   request (the stored set without it, merged into the plan's own removal
 *   for that discount), which the write names in `dependsOn`, so the writer
 *   holds it when the removal isn't written.
 * - Creem refuses a discount without products: when the products a discount
 *   would lose are all it has, the guard plans no removal, and their writes
 *   fail in the plan (`discount_last_product`, also with `--force`), with a hint
 *   naming the discount.
 * - A discount the plan has no item for (no longer in the source, or made in
 *   Creem) gets one, and a skipped one becomes an update: the run changes it.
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
    const after = stored && billingPeriodKey(bodyOf(request));
    if (after !== undefined && after !== billingPeriodKey(stored!))
      changing.set(stored!.id, request);
  }
  const holding = catalog.discounts.filter(
    (d) => d.duration === "repeating" && (d.appliesToProducts ?? []).some((id) => changing.has(id)),
  );
  if (!holding.length) return next;

  // A discount whose every product changes its period would be left with none:
  // they stay on it, and their writes are held.
  const held = new Map<string, DiscountEntity[]>();
  for (const discount of holding) {
    const on = discount.appliesToProducts ?? [];
    if (!on.every((id) => changing.has(id))) continue;
    for (const id of on) held.set(id, [...(held.get(id) ?? []), discount]);
  }

  const items = next.report.items;
  const productItem = (key: string) => items.find((i) => i.kind === "product" && i.key === key);
  for (const [id, discounts] of held) {
    const write = changing.get(id)!;
    next.requests.splice(next.requests.indexOf(write), 1);
    const item = productItem(write.key);
    if (!item) continue;
    item.status = "failed";
    item.error = lastProduct(discounts);
  }

  const added: Removal[] = [];
  for (const discount of holding) {
    const on = discount.appliesToProducts ?? [];
    const off = on.filter((id) => changing.has(id) && !held.has(id));
    if (!off.length) continue;
    const keys = off.map((id) => changing.get(id)!.key);
    const item = discountItem(items, discount, keys);
    let removal = next.requests.find(
      (r): r is Removal => r.type === "detach_discount_products" && r.request.id === discount.id,
    );
    if (removal) {
      const planned = removal.request.updateDiscountRequestEntity.appliesToProducts ?? on;
      // The plan's own removal may take others off too; never down to none:
      // those then leave with the discount's later write.
      let left = planned.filter((id) => !off.includes(id));
      if (!left.length) left = on.filter((id) => !off.includes(id));
      const stays = (key: string) =>
        left.some((id) => id === key || productById.get(id)?.externalId === key);
      removal.request.updateDiscountRequestEntity.appliesToProducts = left;
      removal.removed = [...new Set([...removal.removed.filter((k) => !stays(k)), ...keys])];
    } else {
      removal = {
        type: "detach_discount_products",
        key: item.key,
        request: {
          id: discount.id,
          updateDiscountRequestEntity: { appliesToProducts: on.filter((id) => !off.includes(id)) },
        },
        removed: keys,
      };
      added.push(removal);
    }
    for (const id of off) {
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
 * The plan's item of a stored discount the guard takes products off. Without
 * one it gets one; a skipped one becomes an update, its reason a warning.
 */
function discountItem(
  items: MigrationItem[],
  discount: DiscountEntity,
  keys: string[],
): MigrationItem {
  const found = items.find(
    (i) =>
      i.kind === "discount" &&
      ((discount.externalId && i.key === discount.externalId) || i.adopted_from === discount.id),
  );
  if (found && found.action !== "skip") return found;
  const warning = {
    code: "discount_products_removed",
    message: `Creem counts a repeating discount in billing cycles (this one lasts ${discount.durationInMonths ?? 1}), and the billing period of ${listed(keys)} changes in this run, so ${keys.length === 1 ? "it leaves" : "they leave"} the discount first: the stored count would no longer fit. Add ${keys.length === 1 ? "it" : "them"} back in Creem if the discount should apply.`,
  };
  const item =
    found ??
    newItem({
      kind: "discount",
      key: discount.externalId ?? discount.id,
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

/** The error of a product write held because it is the last product on a repeating discount. */
function lastProduct(discounts: DiscountEntity[]): MigrationError {
  const names = discounts.map(discountName).join(", ");
  const one = discounts.length === 1;
  return {
    code: "discount_last_product",
    message: `Its billing period changes, and it is the last product on the repeating ${one ? "discount" : "discounts"} ${names} in Creem: Creem counts ${one ? "it" : "them"} in billing cycles, so the stored count would no longer fit, and Creem refuses a discount without products. The product is not written.`,
    status: null,
    hint: `Add another product to ${one ? "discount" : "discounts"} ${names} in Creem, or change or delete ${one ? "it" : "them"} there, then run the migration again.`,
  };
}
