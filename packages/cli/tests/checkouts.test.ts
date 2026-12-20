import { it, expect, vi } from "vitest";
import { harness } from "./helpers";
it("checkouts retrieve sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.checkouts, "retrieve").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["checkouts", "get", "ch_1", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { checkoutId: "ch_1" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("checkouts create sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.checkouts, "create").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "checkouts",
    "create",
    "--product",
    "prod_1",
    "--customer-email",
    "person@example.com",
    "--units",
    "3",
    "--custom-price",
    "100",
    "--affiliate-code",
    "aff",
    "--discount",
    "SAVE",
    "--metadata",
    "user=123",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      productId: "prod_1",
      customer: { email: "person@example.com" },
      units: 3,
      customPrice: 100,
      affiliateCode: "aff",
      discountCode: "SAVE",
      metadata: { user: "123" },
    }),
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("checkouts create takes productExternalId through --data", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.checkouts, "create").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "checkouts",
    "create",
    "--data",
    JSON.stringify({ productExternalId: "pro" }),
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { productExternalId: "pro" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
});
it("checkouts create takes the product's key through --product-external-id", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.checkouts, "create").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["checkouts", "create", "--product-external-id", "pro", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { productExternalId: "pro" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
});
it("checkouts create refuses --product together with --product-external-id", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.checkouts, "create");
  const result = await h.run([
    "checkouts",
    "create",
    "--product",
    "prod_1",
    "--product-external-id",
    "pro",
    "--json",
  ]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("Supply one product");
  expect(spy).not.toHaveBeenCalled();
});
it.each([{ units: 2 }, { productId: "prod_1", productExternalId: "pro" }])(
  "checkouts create needs exactly one product: %j",
  async (body) => {
    const h = harness();
    const spy = vi.spyOn(h.client.checkouts, "create");
    const result = await h.run(["checkouts", "create", "--data", JSON.stringify(body), "--json"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Supply one product");
    expect(spy).not.toHaveBeenCalled();
  },
);
