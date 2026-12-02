import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// ENG-3548: the CLI keeps its login in ~/.creem (src/lib/config.ts), read from
// the home directory when the module loads. Every test file gets its own empty
// home before it imports anything, so a developer's `creem login` never changes
// what a test sees, and no test writes to the real file.
const home = mkdtempSync(join(tmpdir(), "creem-cli-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;

afterAll(() => rmSync(home, { recursive: true, force: true }));
