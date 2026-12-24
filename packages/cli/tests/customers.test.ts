import { it, expect, vi } from "vitest";
import { harness } from "./helpers";
it("customers list sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.customers, "list").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["customers", "list", "--page", "2", "--limit", "3", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { pageNumber: 2, pageSize: 3 },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers list sends --email as the email filter", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.customers, "list").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["customers", "list", "--email", "buyer@example.com", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { pageNumber: 1, pageSize: 20, email: "buyer@example.com" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
});
it("customers getOrders sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.customers, "getOrders")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "customers",
    "orders",
    "cust_1",
    "--page",
    "2",
    "--limit",
    "3",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { id: "cust_1", pageNumber: 2, pageSize: 3 },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers listSubscriptions sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.customers, "listSubscriptions")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "customers",
    "subscriptions",
    "cust_1",
    "--page",
    "2",
    "--limit",
    "3",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { id: "cust_1", pageNumber: 2, pageSize: 3 },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers listLicenses sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.customers, "listLicenses")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "customers",
    "licenses",
    "cust_1",
    "--page",
    "2",
    "--limit",
    "3",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { id: "cust_1", pageNumber: 2, pageSize: 3 },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers retrieve sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.customers, "retrieve").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["customers", "get", "--email", "person@example.com", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { email: "person@example.com" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers create sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.customers, "create").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "customers",
    "create",
    "--email",
    "person@example.com",
    "--name",
    "Person",
    "--external-id",
    "user-42",
    "--metadata",
    "x=1",
    "--metadata",
    "x=2",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      email: "person@example.com",
      name: "Person",
      externalId: "user-42",
      metadata: { x: "2" },
    }),
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers create sends a customer without --name", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.customers, "create").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["customers", "create", "--email", "person@example.com", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { email: "person@example.com" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers update sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.customers, "update").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "customers",
    "update",
    "cust_1",
    "--name",
    "Updated",
    "--yes",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ customerId: "cust_1", name: "Updated" }),
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers generateBillingLinks sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.customers, "generateBillingLinks")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["customers", "billing", "cust_1", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ customerId: "cust_1" }),
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("customers billing opens one subscription with subscriptionId in --data", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.customers, "generateBillingLinks")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "customers",
    "billing",
    "cust_1",
    "--data",
    JSON.stringify({ subscriptionId: "sub_1" }),
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { customerId: "cust_1", subscriptionId: "sub_1" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
});
