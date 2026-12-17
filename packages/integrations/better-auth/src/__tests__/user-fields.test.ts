import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";
import { creem } from "../index.js";

/** Real Better Auth instance: the sign-up and update-user routes decide what a user may write. */
const createAuth = () => {
  const db: Record<string, any[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    creem_subscription: [],
  };
  const auth = betterAuth({
    baseURL: "http://localhost:3000",
    secret: "test-secret-test-secret-test-secret",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    plugins: [creem({ apiKey: "creem_test_placeholder", testMode: true })],
  });
  let cookie = "";
  const post = async (path: string, body: unknown) => {
    const response = await auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    const cookies = response.headers.getSetCookie();
    if (cookies.length) cookie = cookies.map((value) => value.split(";")[0]).join("; ");
    return response;
  };
  return { db, post };
};

const account = { email: "user@example.com", password: "password1234", name: "User" };

describe("server-owned user fields", () => {
  it("sign-up stores neither field from the request", async () => {
    const { db, post } = createAuth();
    await post("/sign-up/email", { ...account, creemCustomerId: "cust_other", hadTrial: true });
    for (const user of db.user!) {
      expect(user.creemCustomerId ?? null).toBeNull();
      expect(user.hadTrial).toBe(false);
    }
  });

  it.each([{ creemCustomerId: "cust_other" }, { hadTrial: false }])(
    "update-user cannot write %o",
    async (update) => {
      const { db, post } = createAuth();
      expect((await post("/sign-up/email", account)).status).toBe(200);
      Object.assign(db.user![0], { creemCustomerId: "cust_own", hadTrial: true });

      await post("/update-user", update);

      expect(db.user![0]).toMatchObject({ creemCustomerId: "cust_own", hadTrial: true });
    },
  );

  it("sign-up without the fields still works", async () => {
    const { db, post } = createAuth();
    const response = await post("/sign-up/email", account);
    expect(response.status).toBe(200);
    expect(db.user![0].hadTrial).toBe(false);
  });
});
