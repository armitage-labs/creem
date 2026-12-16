import { it, expect, vi } from "vitest";
import { harness } from "./helpers";

it.each([
  ["activate", ["--instance-name", "Laptop"], { instanceName: "Laptop" }],
  ["validate", ["--instance-id", "ins_1"], { instanceId: "ins_1" }],
  ["validate", [], {}],
  ["deactivate", ["--instance-id", "ins_1", "--yes"], { instanceId: "ins_1" }],
] as const)("client-licenses %s %j sends the exact SDK arguments", async (verb, flags, body) => {
  const h = harness();
  const spy = vi.spyOn(h.client.clientLicenses, verb).mockRejectedValue(new Error("SDK_SENTINEL"));
  const result = await h.run([
    "client-licenses",
    verb,
    "--key",
    "license-secret",
    ...flags,
    "--json",
  ]);
  expect(spy, result.stderr).toHaveBeenCalledExactlyOnceWith(
    { key: "license-secret", ...body },
    expect.objectContaining({ retries: { strategy: "none" } }),
  );
  expect(result.stderr).toContain("SDK_SENTINEL");
  expect(result.stdout).toBe("");
});
it("client-licenses deactivate asks for --yes in machine output", async () => {
  const h = harness();
  const spy = vi.spyOn(h.client.clientLicenses, "deactivate");
  const result = await h.run([
    "client-licenses",
    "deactivate",
    "--key",
    "license-secret",
    "--instance-id",
    "ins_1",
    "--json",
  ]);
  expect(spy).not.toHaveBeenCalled();
  expect(result.stderr).toContain("requires --yes");
});
it("never prints the license key: an error that echoes it shows [REDACTED]", async () => {
  const h = harness();
  vi.spyOn(h.client.clientLicenses, "validate").mockRejectedValue(
    new Error("License key license-secret-42 is not valid"),
  );
  const result = await h.run([
    "client-licenses",
    "validate",
    "--data",
    JSON.stringify({ key: "license-secret-42" }),
    "--json",
  ]);
  expect(result.stderr).toContain("License key [REDACTED] is not valid");
  expect(result.stderr).not.toContain("license-secret-42");
});
