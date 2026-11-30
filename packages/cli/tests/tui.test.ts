import { it, expect, vi } from "vitest";
import { harness } from "./helpers";
import { getProductsTuiDescriptor } from "../src/tui/products";
import { getCustomersTuiDescriptor } from "../src/tui/customers";
import { getSubscriptionsTuiDescriptor } from "../src/tui/subscriptions";
import { getTransactionsTuiDescriptor } from "../src/tui/transactions";
it("all existing TUI lists use typed SDK pages, including authoritative subscription search", async () => {
  const h = harness();
  const result = {
    result: {
      items: [],
      pagination: { currentPage: 2, totalPages: 2, totalRecords: 20, nextPage: 0, prevPage: 1 },
    },
  };
  const products = vi.spyOn(h.client.products, "search").mockResolvedValue(result as never);
  const customers = vi.spyOn(h.client.customers, "list").mockResolvedValue(result as never);
  const subscriptions = vi
    .spyOn(h.client.subscriptions, "search")
    .mockResolvedValue(result as never);
  const transactions = vi.spyOn(h.client.transactions, "search").mockResolvedValue(result as never);
  for (const descriptor of [
    getProductsTuiDescriptor(h.context),
    getCustomersTuiDescriptor(h.context),
    getSubscriptionsTuiDescriptor(h.context),
    getTransactionsTuiDescriptor(h.context),
  ])
    expect(await descriptor.fetchPage(2, 10)).toEqual({ items: [], hasMore: false, total: 20 });
  expect(products).toHaveBeenCalledWith({ pageNumber: 2, pageSize: 10 });
  expect(customers).toHaveBeenCalledWith({ pageNumber: 2, pageSize: 10 });
  expect(subscriptions).toHaveBeenCalledWith({ pageNumber: 2, pageSize: 10 });
  expect(transactions).toHaveBeenCalledExactlyOnceWith({ pageNumber: 2, pageSize: 10 });
});
it("shows a billing type the CLI doesn't know as it is, not as recurring", () => {
  const h = harness();
  const billing = getProductsTuiDescriptor(h.context).columns.find((c) => c.header === "Billing")!;
  const product = (billingType: string, billingPeriod?: string) =>
    ({ id: "prod_1", billingType, billingPeriod }) as never;

  expect(billing.value(product("onetime"))).toBe("One-time");
  expect(billing.value(product("recurring", "every-year"))).toBe("Recurring / year");
  // creem 2 passes values the API adds later through (open response enums).
  expect(billing.value(product("usage_only", "every-month"))).toBe("usage_only");
});

it.each([
  [2, "Every 2 weeks"],
  [3, "Every 3 weeks"],
  [1, "Every 1 week"],
])("shows the custom cadence for a %i-week product", (count, expected) => {
  const h = harness();
  const billing = getProductsTuiDescriptor(h.context).columns.find((c) => c.header === "Billing")!;
  const product = {
    billingType: "recurring",
    billingPeriod: "custom",
    recurringInterval: "week",
    recurringIntervalCount: count,
  } as never;

  expect(billing.value(product)).toBe(expected);
});

it("preserves the monthly preset label when cadence fields are present", () => {
  const h = harness();
  const billing = getProductsTuiDescriptor(h.context).columns.find((c) => c.header === "Billing")!;
  const product = {
    billingType: "recurring",
    billingPeriod: "every-month",
    recurringInterval: "month",
    recurringIntervalCount: 1,
  } as never;

  expect(billing.value(product)).toBe("Recurring / month");
});
