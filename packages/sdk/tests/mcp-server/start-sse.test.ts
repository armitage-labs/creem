import { once } from "node:events";
import { request, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startSSE } from "../../src/mcp-server/cli/start/impl.js";

describe("mcp start --transport sse", () => {
  let server: Server;

  beforeEach(async () => {
    server = startSSE({
      transport: "sse",
      port: 0,
      "api-key": "creem_test_placeholder",
      "log-level": "error",
    });
    if (!server.listening) await once(server, "listening");
  });

  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  const send = async (method: string, path: string, host: string) => {
    const { port } = server.address() as AddressInfo;
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host } });
    req.end();
    const [response] = (await once(req, "response")) as [IncomingMessage];
    return response;
  };

  it("listens on the loopback interface only", () => {
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
  });

  it.each(["localhost:2718", "127.0.0.1:2718"])("serves a client on %s", async (host) => {
    const response = await send("GET", "/sse", host);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    response.destroy();
  });

  it.each([
    ["GET", "/sse"],
    ["POST", "/message?sessionId=1"],
  ])("rejects %s %s for another host name", async (method, path) => {
    const response = await send(method, path, "attacker.example");
    expect(response.statusCode).toBe(403);
    response.destroy();
  });
});
