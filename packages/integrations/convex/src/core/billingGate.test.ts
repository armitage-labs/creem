import { describe, expect, it, vi } from "vitest";
import {
  BILLING_SCOPE_CHANGED_MESSAGE,
  createBillingGate,
} from "./billingGate.js";

describe("createBillingGate", () => {
  const gateFor = (initial: string | undefined) => {
    let current = initial;
    return {
      gate: createBillingGate(() => current),
      switchTo: (next: string | undefined) => (current = next),
    };
  };

  it("sends a call for the entity the root bills", async () => {
    const { gate } = gateFor("org_2");
    const request = vi.fn().mockResolvedValue("sent");
    await expect(
      gate.send({ startedFor: "org_2", bills: "org_2" }, request),
    ).resolves.toBe("sent");
    expect(request).toHaveBeenCalled();
  });

  it.each([
    [
      "started for the default entity, root now names one",
      undefined,
      undefined,
      "org_2",
    ],
    [
      "started for one entity, root now bills another",
      "org_2",
      "org_2",
      "org_3",
    ],
    [
      "a default-entity command under a named root",
      "org_2",
      undefined,
      "org_2",
    ],
  ])("refuses %s", async (_, startedFor, bills, now) => {
    const { gate, switchTo } = gateFor(startedFor);
    switchTo(now);
    const request = vi.fn();
    await expect(gate.send({ startedFor, bills }, request)).rejects.toThrow(
      BILLING_SCOPE_CHANGED_MESSAGE,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("allows default-entity calls only while the root names none", () => {
    const { gate, switchTo } = gateFor(undefined);
    expect(gate.allowsDefaultEntity()).toBe(true);
    switchTo("org_2");
    expect(gate.allowsDefaultEntity()).toBe(false);
  });
});
