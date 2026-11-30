import type { DiscountEntity, ProductEntity } from "creem/models/components";
import { issue } from "./plan";
import type { MigrationIssue } from "./report";

/**
 * A repeating discount's months in the source and its billing cycles in Creem,
 * shared by the migrators. The sources count a repeating discount in calendar
 * months from the first charge and discount every charge whose period starts
 * within them (Lemon Squeezy: "years x 12" for a yearly subscription); Creem's
 * checkout counts the same field in billing cycles of the product bought.
 */

/** The billing cycles of a `period`-month product that start within `months` months. */
export const cyclesOf = (months: number, period: number) => Math.ceil(months / period);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A repeating discount's months in the source, its cycle count in Creem, and the products it leaves out. */
export interface Repeating {
  months: number;
  /** `undefined` when only one-time products keep the discount. */
  cycles: number | undefined;
  dropped: { key: string; why: string }[];
}

/**
 * Per product the months are the cycles that start within them, so the count
 * is rounded up (monthly: N, quarterly: ceil(N/3), yearly: ceil(N/12)). One
 * count fits one group of products: the largest (on a tie the monthly one,
 * else the smaller count) keeps the discount and the others lose it, so it is
 * narrower than in the source, never looser. A product not billed in whole
 * months gets no count. A one-time product gets the discount once whatever
 * the count, so it always keeps it.
 *
 * `periodOf` gives a product key's period in months: 0 for one-time, and
 * `undefined` when it isn't whole months.
 */
export function repeatingCycles(
  months: number,
  applies: string[],
  periodOf: (key: string) => number | undefined,
): (Repeating & { keep: string[] }) | { skip: MigrationIssue } {
  const groups = new Map<number, string[]>();
  for (const key of applies) {
    const period = periodOf(key);
    if (period)
      groups.set(cyclesOf(months, period), [...(groups.get(cyclesOf(months, period)) ?? []), key]);
  }
  const monthly = (keys: string[]) => keys.some((k) => periodOf(k) === 1);
  const best = [...groups].sort(
    ([a, x], [b, y]) => y.length - x.length || Number(monthly(y)) - Number(monthly(x)) || a - b,
  )[0];
  const oneTime = applies.filter((k) => periodOf(k) === 0);
  if (!best && !oneTime.length)
    return {
      skip: issue(
        "duration_unsupported",
        "Creem counts a repeating discount in billing cycles, not months, and none of the discount's products is billed in whole months. Create it in Creem with a cycle count.",
      ),
    };
  const kept = new Set([...(best?.[1] ?? []), ...oneTime]);
  const dropped = applies
    .filter((k) => !kept.has(k))
    .map((key) => ({ key, why: cycleReason(months, periodOf(key)) }));
  return { months, cycles: best?.[0], keep: applies.filter((k) => kept.has(k)), dropped };
}

/**
 * A redeemed discount keeps its count in Creem (`discount_redeemed`), so a
 * planned count that differs gives way to the stored one, on the products it
 * fits: those whose cycles are that count, and the one-time ones. `undefined`
 * when no recurring product fits it: the update then fails as before.
 */
export function storedCount(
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

type Terms = "type" | "percentage" | "amount" | "currency" | "duration" | "durationInMonths";
/** Whether `body` changes what a redeemed discount keeps: amount, type, currency and duration. */
export const changesTerms = (d: DiscountEntity, body: Partial<Pick<DiscountEntity, Terms>>) =>
  (["type", "percentage", "amount", "currency", "duration", "durationInMonths"] as const).some(
    (k) => body[k] !== undefined && body[k] !== d[k],
  );

/** The `discount_count_kept` warning. */
export const countKept = (id: string, stored: number, planned: number) =>
  issue(
    "discount_count_kept",
    `Creem discount ${id} has been redeemed, so its ${plural(stored, "billing cycle")} can't change to ${plural(planned, "billing cycle")} (\`discount_redeemed\`): it keeps them, on the products they fit. For the new count, create a new discount code in Creem.`,
  );

const PERIOD_MONTHS: Record<string, number> = {
  "every-month": 1,
  "every-three-months": 3,
  "every-six-months": 6,
  "every-year": 12,
};
/**
 * A billing period in months, of a stored Creem product or a planned body: 0
 * for one-time, `undefined` if not whole months.
 */
export function periodMonths(p: {
  billingType?: string | null;
  billingPeriod?: string | null;
  recurringInterval?: string | null;
  recurringIntervalCount?: number | null;
}): number | undefined {
  if (p.billingType !== "recurring") return 0;
  if (p.billingPeriod !== "custom") return PERIOD_MONTHS[p.billingPeriod ?? ""];
  const count = p.recurringIntervalCount ?? 1;
  if (p.recurringInterval === "month") return count;
  if (p.recurringInterval === "year") return 12 * count;
  return undefined;
}

/** Why a product with this period in months doesn't take the discount's count. */
export function cycleReason(months: number, period: number | undefined): string {
  if (period === undefined) return "not billed in whole months";
  return `${plural(months, "month")} are ${plural(cyclesOf(months, period), "billing cycle")} of ${plural(period, "month")}`;
}

/** The `discount_products_narrowed` warning; `source` names the provider ("Polar"). */
export function narrowedWarning(
  source: string,
  { months, cycles, dropped }: Repeating,
): MigrationIssue {
  const list = dropped.map((p) => `${p.key} (${p.why})`).join(", ");
  return issue(
    "discount_products_narrowed",
    cycles === undefined
      ? `Creem counts a repeating discount in billing cycles of whole months, so of ${source}'s products it keeps only the one-time ones, which it discounts once. It doesn't apply to: ${list}.`
      : `Creem counts a repeating discount in billing cycles, not months: it lasts ${plural(cycles, "billing cycle")}, the ones that start within ${source}'s ${plural(months, "month")} on the products it keeps. It doesn't apply to: ${list}.`,
  );
}

/**
 * The products a stored discount keeps, by Creem id. The stored products stay,
 * except the migrated ones the cycle count leaves out: those the source's set
 * narrows away (`narrowed`), and keyed ones the set doesn't name whose cycles
 * give another count. An unkeyed product whose cycles give another count stays
 * (the merchant added it), with a `discount_product_kept` warning; a narrowed
 * set's warning names the keyed ones too. Without `repeating` every stored
 * product stays.
 */
export function storedProductsKept(
  source: string,
  stored: string[],
  planned: {
    cycles: number | undefined;
    wanted: Set<string>;
    narrowed: Set<string>;
    repeating?: Repeating;
  },
  products: {
    keyOf: (id: string) => string | undefined;
    /** The keys this run writes, whose period is `periodOf`; others have their stored one. */
    plannedKeys: Set<string>;
    periodOf: (key: string) => number | undefined;
    productById: Map<string, ProductEntity>;
  },
  warnings: MigrationIssue[],
): string[] {
  const { cycles, wanted, narrowed, repeating } = planned;
  const offCount: { key: string; why: string }[] = [];
  const unfit: { id: string; why: string }[] = [];
  const kept = stored.filter((id) => {
    const key = products.keyOf(id);
    if (key && narrowed.has(key)) return false;
    if (!repeating || (key && wanted.has(key))) return true;
    const product = products.productById.get(id);
    const planned = key !== undefined && products.plannedKeys.has(key);
    if (!planned && !product) return true;
    const period = planned ? products.periodOf(key) : periodMonths(product!);
    if (period === 0 || (period && cyclesOf(repeating.months, period) === cycles)) return true;
    const why = cycleReason(repeating.months, period);
    if (!key) {
      unfit.push({ id, why });
      return true;
    }
    offCount.push({ key, why });
    return false;
  });
  if (repeating && offCount.length) {
    const warning = narrowedWarning(source, {
      ...repeating,
      dropped: [...repeating.dropped, ...offCount],
    });
    const at = warnings.findIndex((w) => w.code === warning.code);
    if (at >= 0) warnings[at] = warning;
    else warnings.push(warning);
  }
  if (repeating && unfit.length)
    warnings.push(
      issue(
        "discount_product_kept",
        `The discount lasts ${plural(cycles!, "billing cycle")} in Creem, which isn't ${source}'s ${plural(repeating.months, "month")} on ${unfit.map((p) => `${p.id} (${p.why})`).join(", ")}. The migrator didn't add ${unfit.length === 1 ? `it (it has no ${source} key)` : `them (they have no ${source} key)`}, so ${unfit.length === 1 ? "it stays" : "they stay"}; remove ${unfit.length === 1 ? "it" : "them"} in Creem if the discount shouldn't apply. This warning repeats on every run.`,
      ),
    );
  return kept;
}
