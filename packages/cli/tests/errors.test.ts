import { it, expect } from "vitest";
import { RequestTimeoutError, SDKValidationError } from "creem/models/errors";
import { describeError, CliError, redact } from "../src/lib/errors";
it("timeout has network exit code and repair guidance", () => {
  const r = describeError(new RequestTimeoutError("timed out"));
  expect(r.exitCode).toBe(5);
  expect(r.result.error.suggestion).toContain("--timeout");
});
it("SDK input failures have validation exit code without exposing secret values", () => {
  const r = describeError(
    new SDKValidationError("Bad input", new Error("license-secret"), { key: "license-secret" }),
    ["license-secret"],
  );
  expect(r.exitCode).toBe(2);
  expect(JSON.stringify(r)).not.toContain("license-secret");
});
it("unexpected failures and auth failures have distinct exits", () => {
  expect(describeError(new Error("oops")).exitCode).toBe(1);
  expect(describeError(new CliError("auth", 3)).exitCode).toBe(3);
});

it("redacts secrets containing JSON escape characters", () => {
  const secret = 'license-"quoted"-\\key';
  const result = describeError(new Error(`Rejected ${secret}`), [secret]);
  expect(result.result.error.message).toBe("Rejected [REDACTED]");
});
it("redacts a key and keeps the npm scope, which has a key's shape", () => {
  expect(redact("npm install @creem_io/cli with creem_test_abc123 and creem_live_x-9")).toBe(
    "npm install @creem_io/cli with [REDACTED] and [REDACTED]",
  );
  expect(redact("user@creem_iosecret and @creem_io")).toBe("user@[REDACTED] and @[REDACTED]");
});

it("reads the message of an error the API nests under `error`", () => {
  const nested = Object.assign(new Error("API error"), {
    statusCode: 400,
    body: JSON.stringify({
      error: {
        type: "invalid_request_error",
        code: null,
        message: "unit_label should not be empty",
      },
    }),
  });
  expect(describeError(nested).result.error.message).toBe("unit_label should not be empty");
  const flat = Object.assign(new Error("API error"), {
    statusCode: 400,
    body: JSON.stringify({ code: "validation_failed", message: "price is too low" }),
  });
  expect(describeError(flat).result.error.message).toBe("price is too low");
});
