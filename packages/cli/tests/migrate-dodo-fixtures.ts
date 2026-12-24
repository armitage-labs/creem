import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { SlotPost } from "./migrate-fixtures";

/**
 * Test doubles for the Dodo Payments API, from hand-written fixtures in the
 * shapes of the API reference and its official TypeScript SDK (no live
 * account was used). The fetch double serves the products, meters, discounts
 * and product collections, pages lists by `page_number` and `page_size`
 * (at most `pageSize` items a page, like a server that caps it), serves the
 * presigned file downloads, and takes the uploads to CREEM's upload slots.
 */

const FIXTURES = join(__dirname, "fixtures", "dodo", "hand-written");
const read = (name: string) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));

/** A fixture API key: never a real one. */
export const DODO_KEY = "dodo_fixture_key_d4c2b1a0";
export const DODO_BUSINESS_ID = "bus_0NYexampleStudio01";
export const FILE_HOST = "files.dodo.test";

type Json = Record<string, any>;

export function dodoDocs() {
  return {
    business: read("business") as Json,
    products: read("products") as Json[],
    archived: read("archived_products") as Json[],
    meters: read("meters") as Json[],
    discounts: read("discounts") as Json[],
    collections: read("collections") as Json[],
  };
}
export type DodoDocs = ReturnType<typeof dodoDocs>;

export interface DodoRequest {
  method: string;
  url: string;
  authorization: string | null;
}

/** The bytes of a fixture file download, by Dodo Payments file id. */
export const fileBytes = (id: string) => Buffer.from(`bytes of ${id}\n`);

export function dodoFetch(
  docs: DodoDocs = dodoDocs(),
  options: { host?: string; pageSize?: number } = {},
) {
  const host = options.host ?? "test.dodopayments.com";
  const requests: DodoRequest[] = [];
  const slotPosts: SlotPost[] = [];
  const failing = new Set<string>();
  const summary = (p: Json) => ({
    product_id: p.product_id,
    business_id: p.business_id,
    name: p.name,
    is_recurring: p.is_recurring,
    tax_category: p.tax_category,
    created_at: p.created_at,
    updated_at: p.updated_at,
    entitlements: p.entitlements,
    metadata: p.metadata,
    brand_id: p.brand_id,
    description: p.description,
    image: p.image,
    pricing_mode: p.pricing_mode ?? null,
    // The list gives the amount as `price` and the full price as `price_detail`.
    price: p.price?.price ?? p.price?.fixed_price ?? null,
    price_detail: p.price ?? null,
    currency: p.price?.currency ?? null,
  });
  const page = (url: URL, items: Json[]) => {
    const size = Math.min(Number(url.searchParams.get("page_size") ?? 10), options.pageSize ?? 100);
    const number = Number(url.searchParams.get("page_number") ?? 0);
    return Response.json({ items: items.slice(number * size, (number + 1) * size) });
  };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === host || url.hostname.endsWith(".dodopayments.com")) {
      requests.push({
        method: request.method,
        url: url.toString(),
        authorization: request.headers.get("authorization"),
      });
      if (request.method !== "GET") throw new Error(`DODO_WRITE_REFUSED ${request.method} ${url}`);
      const path = url.pathname;
      if (
        /^\/(customers|subscriptions|payments|refunds|license_keys|license_key_instances|webhooks|events|checkouts)/.test(
          path,
        )
      )
        throw new Error(`UNEXPECTED_DODO_FETCH ${path}`);
      if ([...failing].some((p) => path.startsWith(p)))
        return Response.json({ code: "INTERNAL", message: "boom" }, { status: 500 });
      if (path === "/me") return Response.json(docs.business);
      if (path === "/products")
        return page(
          url,
          (url.searchParams.get("archived") === "true" ? docs.archived : docs.products).map(
            summary,
          ),
        );
      const product = /^\/products\/([^/]+)$/.exec(path);
      if (product) {
        // Dodo Payments answers 404 for an archived product: only the list has it.
        const found = docs.products.find((p) => p.product_id === decodeURIComponent(product[1]));
        return found
          ? Response.json(structuredClone(found))
          : Response.json({ code: "NOT_FOUND" }, { status: 404 });
      }
      const meter = /^\/meters\/([^/]+)$/.exec(path);
      if (meter) {
        const found = docs.meters.find((m) => m.id === decodeURIComponent(meter[1]));
        return found ? Response.json(found) : Response.json({ code: "NOT_FOUND" }, { status: 404 });
      }
      if (path === "/discounts") return page(url, docs.discounts);
      if (path === "/product-collections") return page(url, docs.collections);
      return Response.json({ code: "NOT_FOUND" }, { status: 404 });
    }
    if (url.hostname === FILE_HOST) {
      requests.push({
        method: request.method,
        url: url.toString(),
        authorization: request.headers.get("authorization"),
      });
      if (failing.has(url.pathname)) return new Response("expired", { status: 403 });
      return new Response(new Uint8Array(fileBytes(url.pathname.slice(1))));
    }
    if (url.hostname === "uploads.creem.test") {
      const form = await request.formData();
      const fields: Record<string, string> = {};
      let file = Buffer.alloc(0);
      for (const [key, value] of form.entries()) {
        if (typeof value === "string") fields[key] = value;
        else file = Buffer.from(await value.arrayBuffer());
      }
      slotPosts.push({ url: url.toString(), fields, file });
      return new Response(null, { status: 204 });
    }
    throw new Error(`UNEXPECTED_FETCH ${request.method} ${url}`);
  });
  return {
    fetcher,
    requests,
    slotPosts,
    /** Answers 500 to every API path starting with `path`, or 403 to a file download path. */
    fail: (path: string) => failing.add(path),
  };
}
