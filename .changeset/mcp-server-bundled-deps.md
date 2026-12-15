---
"creem": patch
---

Update the libraries bundled into the `mcp` binary to versions without known vulnerabilities: body-parser 1.20.9, express 4.22.3, fast-uri 3.1.9, `@modelcontextprotocol/sdk` 1.32.2, path-to-regexp 0.1.13, proxy-addr 2.0.8, qs 6.16.3 and zod 4.6.7. The binary is one prebuilt file, so `npm audit` could not report the old copies. The SDK's own dependency ranges are unchanged.
