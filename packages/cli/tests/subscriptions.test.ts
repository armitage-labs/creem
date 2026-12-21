import { it, expect, vi } from "vitest";
import { harness } from "./helpers";
it("subscriptions get sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.subscriptions, "get").mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["subscriptions", "get", "sub_1", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { subscriptionId: "sub_1" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions search sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "search")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["subscriptions", "list", "--page", "2", "--limit", "3", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { pageNumber: 2, pageSize: 3 },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions cancel sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "cancel")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "subscriptions",
    "cancel",
    "sub_1",
    "--mode",
    "scheduled",
    "--on-execute",
    "pause",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      cancelSubscriptionRequestEntity: expect.objectContaining({
        mode: "scheduled",
        onExecute: "pause",
      }),
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions cancel preserves immediate mode when --mode is omitted", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "cancel")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["subscriptions", "cancel", "sub_1", "--yes", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      cancelSubscriptionRequestEntity: expect.objectContaining({ mode: "immediate" }),
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions update sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "update")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "subscriptions",
    "update",
    "sub_1",
    "--item",
    '{"id":"item_1","units":2}',
    "--update-behavior",
    "proration-none",
    "--yes",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      updateSubscriptionRequestEntity: expect.objectContaining({
        items: [{ id: "item_1", units: 2 }],
        updateBehavior: "proration-none",
      }),
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions upgrade sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "upgrade")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "subscriptions",
    "upgrade",
    "sub_1",
    "--product",
    "prod_1",
    "--yes",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      upgradeSubscriptionRequestEntity: expect.objectContaining({ productId: "prod_1" }),
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions pause sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "pause")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["subscriptions", "pause", "sub_1", "--yes", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { id: "sub_1" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions resume sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "resume")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["subscriptions", "resume", "sub_1", "--json"]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { id: "sub_1" },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions end-trial sends the exact SDK arguments", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "endTrial")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "subscriptions",
    "end-trial",
    "sub_1",
    "--charge-behavior",
    "charge_immediately",
    "--yes",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      endTrialSubscriptionRequestEntity: { chargeBehavior: "charge_immediately" },
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("subscriptions end-trial asks before it charges", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "endTrial")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run(["subscriptions", "end-trial", "sub_1", "--json"]);
  expect(spy, result.stderr).not.toHaveBeenCalled();
});
it("subscriptions upgrade takes productExternalId through --data", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "upgrade")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "subscriptions",
    "upgrade",
    "sub_1",
    "--data",
    JSON.stringify({ productExternalId: "pro" }),
    "--yes",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      upgradeSubscriptionRequestEntity: expect.objectContaining({ productExternalId: "pro" }),
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
});
it("subscriptions upgrade takes the product's key through --product-external-id", async () => {
  const h = harness();
  const spy = vi
    .spyOn(h.client.subscriptions, "upgrade")
    .mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "subscriptions",
    "upgrade",
    "sub_1",
    "--product-external-id",
    "pro",
    "--yes",
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    {
      id: "sub_1",
      upgradeSubscriptionRequestEntity: expect.objectContaining({ productExternalId: "pro" }),
    },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
});
it("subscriptions upgrade needs a product", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.subscriptions, "upgrade");
  const result = await h.run(["subscriptions", "upgrade", "sub_1", "--yes", "--json"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("Supply one product");
  expect(spy).not.toHaveBeenCalled();
});
