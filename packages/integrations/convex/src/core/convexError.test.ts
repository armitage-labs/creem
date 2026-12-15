import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import {
  getBillingErrorMessage,
  getConvexErrorCode,
  getConvexErrorMessage,
} from "./convexError.js";

describe("getConvexErrorMessage", () => {
  it("reads message data from ConvexError", () => {
    expect(
      getConvexErrorMessage(
        new ConvexError({
          message: "Customer not found — complete a checkout first",
        }),
        "Unexpected error occurred",
      ),
    ).toBe("Customer not found — complete a checkout first");
  });

  it("supports string data from older ConvexError throws", () => {
    expect(
      getConvexErrorMessage(
        new ConvexError("Subscription not found"),
        "Unexpected error occurred",
      ),
    ).toBe("Subscription not found");
  });

  it("uses fallback for developer errors", () => {
    expect(
      getConvexErrorMessage(
        new Error("Internal implementation details"),
        "Unexpected error occurred",
      ),
    ).toBe("Unexpected error occurred");
  });
});

describe("getConvexErrorCode", () => {
  it("reads the code of structured ConvexError data", () => {
    expect(
      getConvexErrorCode(
        new ConvexError({ code: "shared-customer", message: "x" }),
      ),
    ).toBe("shared-customer");
  });

  it("returns undefined without a string code", () => {
    expect(getConvexErrorCode(new ConvexError("plain"))).toBeUndefined();
    expect(getConvexErrorCode(new Error("plain"))).toBeUndefined();
  });
});

describe("getBillingErrorMessage", () => {
  const labels = {
    errors: { trial_already_used: "Testphase schon genutzt" },
    entityChanged: "Organisation gewechselt",
  };
  const refused = (code: string) =>
    new ConvexError({ code, message: "server text" });

  it("prefers the label of the error's code, then entityChanged, then the message", () => {
    expect(
      getBillingErrorMessage(refused("trial_already_used"), "fallback", labels),
    ).toBe("Testphase schon genutzt");
    expect(
      getBillingErrorMessage(refused("entity-changed"), "fallback", labels),
    ).toBe("Organisation gewechselt");
    expect(getBillingErrorMessage(refused("other"), "fallback", labels)).toBe(
      "server text",
    );
    expect(getBillingErrorMessage(new Error("x"), "fallback", labels)).toBe(
      "fallback",
    );
  });
});

describe("getBillingErrorMessage lookups", () => {
  const refused = (code: string) =>
    new ConvexError({ code, message: "server text" });

  it("reads only the app's own string labels, never inherited ones", () => {
    expect(
      getBillingErrorMessage(refused("constructor"), "fallback", {
        errors: {},
      }),
    ).toBe("server text");
    expect(
      getBillingErrorMessage(refused("toString"), "fallback", {
        errors: Object.create({ toString: "inherited" }) as Record<
          string,
          string
        >,
      }),
    ).toBe("server text");
  });

  it("prefers the app's label for a code over the widget's own", () => {
    const codeLabels = { "shared-customer": "Shared with another account" };
    expect(
      getBillingErrorMessage(
        refused("shared-customer"),
        "fallback",
        {},
        codeLabels,
      ),
    ).toBe("Shared with another account");
    expect(
      getBillingErrorMessage(
        refused("shared-customer"),
        "fallback",
        { errors: { "shared-customer": "Geteilter Kunde" } },
        codeLabels,
      ),
    ).toBe("Geteilter Kunde");
  });
});
