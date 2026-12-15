import { it, expect, vi } from "vitest";
import { harness } from "./helpers";
import { getProductsTuiDescriptor } from "../src/tui/products";
import { getCustomersTuiDescriptor } from "../src/tui/customers";
import { getSubscriptionsTuiDescriptor } from "../src/tui/subscriptions";
import { getTransactionsTuiDescriptor } from "../src/tui/transactions";
import { launchInteractiveMode } from "../src/tui/engine";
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
it("search keeps characters outside the BMP and backspace removes them whole", async () => {
  const stdin = process.stdin;
  const saved = [stdin, process.stdout].map((s) => Object.getOwnPropertyDescriptor(s, "isTTY"));
  for (const stream of [stdin, process.stdout])
    Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
  const setRawMode = stdin.setRawMode;
  stdin.setRawMode = () => stdin;
  vi.spyOn(stdin, "resume").mockReturnValue(stdin);
  vi.spyOn(stdin, "pause").mockReturnValue(stdin);
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    const queries: string[] = [];
    const done = launchInteractiveMode<{ id: string }>({
      title: "Products",
      columns: [],
      fetchPage: async () => ({ items: [{ id: "prod_1" }], hasMore: false }),
      getId: (p) => p.id,
      renderDetail: () => [],
      commands: [],
      searchFilter: (_, query) => queries.push(query) > 0,
    });
    await new Promise((resolve) => setImmediate(resolve));
    const type = (input: string) => stdin.emit("data", Buffer.from(input));

    type("/");
    type("A🚀B");
    expect(queries.at(-1)).toBe("A🚀B");
    type("\x7f");
    expect(queries.at(-1)).toBe("A🚀");
    type("\x7f");
    expect(queries.at(-1)).toBe("A");

    type("\x03");
    await done;
  } finally {
    stdin.setRawMode = setRawMode;
    [stdin, process.stdout].forEach((stream, i) => {
      if (saved[i]) Object.defineProperty(stream, "isTTY", saved[i]!);
      else delete (stream as { isTTY?: boolean }).isTTY;
    });
    vi.restoreAllMocks();
  }
});

it.each([
  [2, "Every 2 weeks"],
  [3, "Every 3 weeks"],
  [1, "Every week"],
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

it.each([
  ["custom", "week", 1, "Every week"],
  ["custom", "week", 2, "Every 2 weeks"],
  ["custom", "week", 3, "Every 3 weeks"],
  ["custom", null, 2, "custom"],
  ["custom", "week", null, "custom"],
  ["every-month", "week", 2, "every-month"],
])("shows subscription billing period %s (%s, %s) as %s", (billingPeriod, unit, count, label) => {
  const { renderDetail } = getSubscriptionsTuiDescriptor(harness().context);
  const subscription = {
    id: "sub_1",
    mode: "test",
    status: "active",
    customer: "cus_1",
    product: {
      id: "prod_1",
      name: "Plan",
      price: 1000,
      currency: "USD",
      billingPeriod,
      recurringInterval: unit,
      recurringIntervalCount: count,
    },
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  } as Parameters<NonNullable<typeof renderDetail>>[0];

  const lines = renderDetail!(subscription);
  expect(lines.join("\n")).toMatch(new RegExp(`Billing Period +${label}$`, "m"));
});
