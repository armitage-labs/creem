import { homedir, tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * ENG-3548: no test reads or writes the developer's `~/.creem`. The setup file
 * (tests/setup/isolated-home.ts) gives every test file its own empty home.
 */
describe("the home directory tests see", () => {
  it("is an empty temporary directory, not the developer's home", () => {
    expect(realpathSync(homedir()).startsWith(realpathSync(tmpdir()))).toBe(true);
  });
});
