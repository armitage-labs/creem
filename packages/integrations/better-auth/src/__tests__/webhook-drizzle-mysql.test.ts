import Database from "better-sqlite3";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getAuthTables } from "better-auth/db";
import { boolean, mysqlTable, text } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql-proxy";
import { expect, it, vi } from "vitest";
import { creem } from "../index.js";
import { generateSignature } from "../utils.js";
import { mockSubscription } from "./fixtures.js";

// Better Auth's Drizzle adapter has a code path of its own for MySQL: it reads an updated row back
// with the conditions of the update. This runs the real adapter and Drizzle's MySQL query builder.
// SQLite executes the queries, which are valid in both.

const secret = "whsec_drizzle_test";
const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

function setup(status: string) {
  const sqlite = new Database(":memory:");
  const columns = ["id", "productId", "referenceId", "creemCustomerId", "creemSubscriptionId"];
  sqlite.exec(
    `create table creem_subscription (${[...columns, "creemOrderId", "status", "periodStart", "periodEnd", "cancelAtPeriodEnd"].join(", ")})`,
  );
  sqlite
    .prepare(
      "insert into creem_subscription (id, productId, referenceId, creemCustomerId, creemSubscriptionId, status) values (?, ?, ?, ?, ?, ?)",
    )
    .run("row_1", "prod_test_456", "user_123", "cust_test_123", mockSubscription.id, status);

  const creem_subscription = mysqlTable("creem_subscription", {
    id: text("id").primaryKey(),
    productId: text("productId"),
    referenceId: text("referenceId"),
    creemCustomerId: text("creemCustomerId"),
    creemSubscriptionId: text("creemSubscriptionId"),
    creemOrderId: text("creemOrderId"),
    status: text("status"),
    periodStart: text("periodStart"),
    periodEnd: text("periodEnd"),
    cancelAtPeriodEnd: boolean("cancelAtPeriodEnd"),
  });
  // Better Auth checks the whole schema since 1.7, although this test only uses the table above.
  const otherTables = Object.entries(
    getAuthTables({ plugins: [creem({ apiKey: "creem_test_key" })] }),
  )
    .filter(([name]) => name !== "creem_subscription")
    .map(([name, { fields }]) => {
      const columns = Object.keys(fields).map((field) => [field, text(field)]);
      return [
        name,
        mysqlTable(name, { id: text("id").primaryKey(), ...Object.fromEntries(columns) }),
      ];
    });
  const schema = { ...Object.fromEntries(otherTables), creem_subscription };
  const toSqlite = (value: unknown) =>
    value instanceof Date
      ? value.toISOString()
      : typeof value === "boolean"
        ? Number(value)
        : value;
  const db = drizzle(async (query, params, method) => {
    const statement = sqlite.prepare(query);
    if (method === "all") return { rows: statement.raw().all(...params.map(toSqlite)) as any[] };
    const { changes } = statement.run(...params.map(toSqlite));
    return { rows: [{ insertId: 0, affectedRows: changes }] };
  });

  const onGrantAccess = vi.fn();
  const onSubscriptionScheduledCancel = vi.fn();
  const auth = betterAuth({
    baseURL: "https://example.com",
    secret: "a-test-secret-that-is-long-enough-for-better-auth",
    database: drizzleAdapter(db, { provider: "mysql", schema }),
    logger: { disabled: true },
    telemetry: { enabled: false },
    plugins: [
      creem({
        apiKey: "creem_test_key",
        webhookSecret: secret,
        onGrantAccess,
        onSubscriptionScheduledCancel,
      }),
    ],
  });

  return {
    onGrantAccess,
    onSubscriptionScheduledCancel,
    storedStatus: () => sqlite.prepare("select status from creem_subscription").pluck().get(),
    deliver: async (eventType: string, newStatus: string) => {
      const body = JSON.stringify({
        id: "evt_1",
        created_at: Date.now(),
        eventType,
        object: { ...mockSubscription, status: newStatus, current_period_end_date: nextYear },
      });
      return auth.handler(
        new Request("https://example.com/api/auth/creem/webhook", {
          method: "POST",
          headers: { "creem-signature": await generateSignature(body, secret) },
          body,
        }),
      );
    },
  };
}

it.each(["active", "past_due", "paused", "scheduled_cancel", "canceled"])(
  "stores %s and answers 200 on Drizzle with MySQL",
  async (status) => {
    const { deliver, storedStatus } = setup("trialing");
    expect((await deliver(`subscription.${status}`, status)).status).toBe(200);
    expect(storedStatus()).toBe(status);
  },
);

it("does not reopen a canceled subscription on Drizzle with MySQL", async () => {
  const { deliver, storedStatus, onGrantAccess } = setup("canceled");
  expect((await deliver("subscription.active", "active")).status).toBe(200);
  expect(storedStatus()).toBe("canceled");
  expect(onGrantAccess).not.toHaveBeenCalled();
});

it("runs the callbacks of a scheduled cancellation on Drizzle with MySQL", async () => {
  const { deliver, onGrantAccess, onSubscriptionScheduledCancel } = setup("active");
  await deliver("subscription.scheduled_cancel", "scheduled_cancel");
  expect(onSubscriptionScheduledCancel).toHaveBeenCalledTimes(1);
  await deliver("subscription.paid", "scheduled_cancel");
  expect(onGrantAccess).toHaveBeenCalledTimes(1);
});
