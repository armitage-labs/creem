---
"creem": patch
---

Security: `mcp start --transport sse` now accepts connections from the same machine only. Before, it listened on every network interface without authentication, so anyone who could reach the port could call the tools with your API key. It also rejects requests whose `Host` is not `localhost`, `127.0.0.1` or `[::1]`. The default `stdio` transport is unchanged.

If you reached the `sse` server from another machine or through a published container port, run it next to the client, or use Creem's hosted MCP server at `https://mcp.creem.io/mcp`.
