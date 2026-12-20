import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { redact } from "../../errors";
import { contentTypeFor, type FetchFailure, type FileDigest } from "../lemon-squeezy/source";
import { embeddedFileIds, encodeGumroadId, productSkip, variantsNeeded } from "./map";

/**
 * The Gumroad side of `creem migrate gumroad`: the Gumroad API v2 types the
 * migrator reads, and a read-only client. The access token stays on the
 * merchant's machine: it goes only to api.gumroad.com, in the `Authorization`
 * header (never in a query string, so no URL in a log carries it).
 *
 * Field notes (Gumroad API v2 reference, 2026-12): Gumroad has no test mode.
 * Every answer has `success`; an error answers `success: false` and `message`.
 * Ids are base64-like strings (`A-m3CDDC5dlrSdKZp0RFhA==`). Prices are in
 * cents, currencies lowercase. The product list answers variant options
 * (`variants[].options[]`) without an id; their ids come from the read-only
 * Variants API (GET /products/:id/variant_categories and
 * GET /products/:id/variant_categories/:id/variants). `files` is only in
 * GET /products/:id, with signed download URLs, next to the rich content:
 * the product's pages (`rich_content`) and each option's own pages
 * (`variants[].options[].rich_content`), which buyers of that option get
 * when `has_same_rich_content_for_all_variants` is false. A page's `fileEmbed`
 * nodes name the files buyers get by id (`UrlRedirect#alive_product_files`).
 * A product's offer codes (GET /products/:id/offer_codes) are its own and the
 * universal codes that apply to it: those the seller excluded it from, and
 * fixed ones in another currency, are left out (`Link#universal_offer_codes`).
 * Offer codes answer neither their duration in billing cycles nor their limits
 * to certain options, to new or existing customers, or to a minimum quantity.
 */

export interface GumroadUser {
  id?: string;
  user_id?: string;
  name?: string | null;
}

/** A membership tier's price for one recurrence (`monthly`, `yearly`, …). */
export interface GumroadRecurrencePrice {
  price_cents: number;
  suggested_price_cents?: number | null;
  purchasing_power_parity_prices?: Record<string, number> | null;
}

/** A variant option as the product list answers it: without an id. */
export interface GumroadVariantOption {
  name: string;
  price_difference?: number | null;
  purchasing_power_parity_prices?: Record<string, number> | null;
  is_pay_what_you_want?: boolean;
  /** Membership products only: the prices by recurrence. */
  recurrence_prices?: Record<string, GumroadRecurrencePrice> | null;
}

/** A variant as GET /products/:id/variant_categories/:id/variants answers it. */
export interface GumroadVariant {
  id: string;
  name: string;
  price_difference_cents?: number | null;
  max_purchase_count?: number | null;
}

/** A variant category (GET /products/:id/variant_categories) with its variants. */
export interface GumroadVariantCategory {
  id: string;
  title: string;
  variants: GumroadVariant[];
}

export interface GumroadProduct {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  currency: string;
  customizable_price?: boolean | null;
  /** The billing interval of a membership without tiers. */
  subscription_duration?: string | null;
  is_tiered_membership?: boolean;
  variants?: { title: string; options: GumroadVariantOption[] }[];
  /**
   * Not in Gumroad's product: the variant categories and variants the source
   * read from the Variants API, with their ids. Read only for a product with
   * variants that the plan may write; `undefined` when not read.
   */
  variant_categories?: GumroadVariantCategory[];
  published: boolean;
  deleted?: boolean;
  require_shipping?: boolean;
  bundle_products?: unknown[] | null;
  is_in_preorder_state?: boolean;
  max_purchase_count?: number | null;
  purchasing_power_parity_prices?: Record<string, number> | null;
  custom_fields?: unknown[] | null;
  thumbnail_url?: string | null;
  covers?: unknown[] | null;
}

/** A product file as the migrator keeps it: without its signed URL. */
export interface GumroadFile {
  id: string;
  name?: string | null;
  size?: number | null;
  filetype: string;
  stream_only?: boolean;
}

export interface GumroadOfferCode {
  id: string;
  /** The code buyers enter. */
  name: string;
  amount_cents?: number | null;
  percent_off?: number | null;
  currency_type?: string | null;
  max_purchase_count?: number | null;
  minimum_amount_cents?: number | null;
  universal: boolean;
  auto_apply?: boolean;
  valid_at?: string | null;
  expires_at?: string | null;
  times_used?: number | null;
}

/** A rich content page as GET /products/:id answers it. */
export interface GumroadRichContentPage {
  title?: string | null;
  variant_id?: string | null;
  description?: { type?: string; content?: unknown[] } | null;
}

/** What GET /products/:id adds for a product the plan writes. */
export interface GumroadDetail {
  files: GumroadFile[];
  /** Whether the product or any option has rich content (the page buyers get). */
  richContent: boolean;
  /** The file ids the product's own pages embed, in order. */
  embedded: string[];
  /**
   * When buyers get their option's own content: the file ids each option's
   * pages embed, by option name. `undefined` when the options share the
   * product's content.
   */
  optionEmbeds?: Record<string, string[]>;
}

export interface GumroadObjects {
  user: GumroadUser;
  products: GumroadProduct[];
  /** Files and rich content of the products the plan writes, by product id. */
  details: Record<string, GumroadDetail>;
  /** Each offer code once, with the products under whose list it appeared. */
  offerCodes: { code: GumroadOfferCode; productIds: string[] }[];
  /** Downloaded copies, by Gumroad file id. */
  fileDigests: Record<string, FileDigest>;
  /** Why a file couldn't be downloaded, by Gumroad file id. */
  fileFailures: Record<string, string>;
}

export class GumroadApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const BASE_URL = "https://api.gumroad.com/v2";

export class GumroadClient {
  private readonly fetcher: typeof fetch;
  private readonly delayMs: number;
  private readonly attempts: number;

  constructor(
    private readonly token: string,
    options: { fetch?: typeof fetch; delayMs?: number; attempts?: number } = {},
  ) {
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
    this.delayMs = options.delayMs ?? 500;
    this.attempts = options.attempts ?? 3;
  }

  /**
   * A GET with retries on 429 (honouring `Retry-After`) and 5xx. The token goes
   * only to the Gumroad API; a download URL comes from API data and gets none.
   * Errors carry neither the token nor the URL (download URLs are signed).
   */
  private async request(url: string, api: boolean): Promise<Response> {
    const secrets = [this.token, url];
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      let wait = this.delayMs * 2 ** attempt;
      try {
        const response = await this.fetcher(url, {
          method: "GET",
          headers: api
            ? { Accept: "application/json", Authorization: `Bearer ${this.token}` }
            : { Accept: "*/*" },
        });
        if (response.ok) return response;
        const text = api ? redact(await response.text(), secrets) : "";
        const reason = api ? (gumroadMessage(text) ?? text) : "download refused";
        lastError = new GumroadApiError(
          `Gumroad ${api ? "API" : "file"} error (${response.status}): ${reason}`,
          response.status,
        );
        if (response.status !== 429 && response.status < 500) break;
        const retryAfter = Number(response.headers.get("retry-after"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) wait = retryAfter * 1000;
      } catch (error) {
        lastError = new Error(
          redact(error instanceof Error ? error.message : String(error), secrets),
        );
      }
      if (attempt < this.attempts && wait > 0)
        await new Promise((resolve) => setTimeout(resolve, wait));
    }
    throw lastError ?? new Error("Gumroad request failed");
  }

  async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const body = (await (await this.request(url.toString(), true)).json()) as {
      success?: boolean;
      message?: string;
    };
    if (body.success === false)
      throw new GumroadApiError(
        `Gumroad API error: ${redact(body.message ?? "success: false", [this.token])}`,
        200,
      );
    return body as T;
  }

  /** Every page of a Gumroad list (`page_key` from the previous `next_page_key`). */
  async list<T>(path: string, field: string): Promise<T[]> {
    const items: T[] = [];
    const seen = new Set<string>();
    let pageKey: string | undefined;
    do {
      const body = await this.get<Record<string, unknown>>(
        path,
        pageKey ? { page_key: pageKey } : {},
      );
      items.push(...((body[field] as T[] | undefined) ?? []));
      pageKey = typeof body.next_page_key === "string" ? body.next_page_key : undefined;
      if (pageKey && seen.has(pageKey))
        throw new Error(`Gumroad answered the page key of ${path} twice.`);
      if (pageKey) seen.add(pageKey);
    } while (pageKey);
    return items;
  }

  async user(): Promise<GumroadUser> {
    return (await this.get<{ user: GumroadUser }>("/user")).user;
  }

  /** Downloads a file from its signed URL to `path` and hashes it on the way. */
  async download(url: string, path: string): Promise<{ sha256: string; size: number }> {
    const response = await this.request(url, false);
    if (!response.body) throw new Error("The Gumroad file download returned no body.");
    const hash = createHash("sha256");
    const out = createWriteStream(path);
    let size = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        hash.update(chunk);
        size += chunk.length;
        if (!out.write(chunk))
          await new Promise<void>((resolve) => out.once("drain", () => resolve()));
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        out.end((error?: Error | null) => (error ? reject(error) : resolve())),
      );
    }
    return { sha256: hash.digest("base64"), size };
  }
}

function gumroadMessage(text: string): string | undefined {
  try {
    const body = JSON.parse(text) as { message?: unknown };
    return typeof body.message === "string" ? body.message : undefined;
  } catch {
    return undefined;
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Reads the catalog: the products, the variant categories and variants of each
 * product with variants that the plan may write (their ids, which the product
 * list doesn't answer), the files of each product the plan writes (downloaded
 * into `downloadDir`, as for Lemon Squeezy), and the offer codes of every
 * product that isn't deleted. Only GETs; customers, sales, subscribers and
 * license keys are never read.
 */
export async function fetchGumroadCatalog(
  client: GumroadClient,
  options: { user: GumroadUser; downloadDir: string; includeArchived?: boolean },
): Promise<{ objects: GumroadObjects; failures: FetchFailure[] }> {
  const failures: FetchFailure[] = [];
  const objects: GumroadObjects = {
    user: options.user,
    products: [],
    details: {},
    offerCodes: [],
    fileDigests: {},
    fileFailures: {},
  };
  try {
    objects.products = await client.list<GumroadProduct>("/products", "products");
  } catch (error) {
    failures.push({ kind: "products", message: message(error) });
  }
  const codes = new Map<string, { code: GumroadOfferCode; productIds: string[] }>();
  for (const product of objects.products) {
    if (product.deleted) continue;
    const path = `/products/${encodeURIComponent(product.id)}`;
    if (variantsNeeded(product, Boolean(options.includeArchived))) {
      try {
        const categories: GumroadVariantCategory[] = [];
        for (const { id, title } of await client.list<{ id: string; title: string }>(
          `${path}/variant_categories`,
          "variant_categories",
        ))
          categories.push({
            id,
            title,
            variants: (
              await client.list<GumroadVariant>(
                `${path}/variant_categories/${encodeURIComponent(id)}/variants`,
                "variants",
              )
            ).map((v) => ({
              id: v.id,
              name: v.name,
              price_difference_cents: v.price_difference_cents ?? null,
              max_purchase_count: v.max_purchase_count ?? null,
            })),
          });
        product.variant_categories = categories;
      } catch (error) {
        failures.push({ kind: `variants of product ${product.id}`, message: message(error) });
      }
    }
    if (!productSkip(product, Boolean(options.includeArchived))) {
      try {
        const { product: detail } = await client.get<{
          product: {
            files?: (GumroadFile & { url?: string })[];
            rich_content?: GumroadRichContentPage[] | null;
            has_same_rich_content_for_all_variants?: boolean;
            variants?: {
              title: string;
              options: { name: string; rich_content?: GumroadRichContentPage[] | null }[];
            }[];
          };
        }>(path);
        const files: GumroadFile[] = [];
        for (const { url, ...file } of detail.files ?? []) {
          files.push(file);
          if (file.filetype === "link" || !url) continue;
          const local = join(options.downloadDir, encodeGumroadId(file.id));
          try {
            const digest = await client.download(url, local);
            objects.fileDigests[file.id] = {
              ...digest,
              contentType: contentTypeFor(file.filetype),
              path: local,
            };
          } catch (error) {
            // One file that can't be downloaded skips that file, not the run.
            objects.fileFailures[file.id] = message(error);
          }
        }
        const choices = (detail.variants ?? []).flatMap((c) => c.options);
        // Gumroad answers an option's pages only when buyers get them (an empty
        // list while the options share the product's content), so pages on any
        // option also mean per-option content, as in Gumroad's recoverable state.
        const perOption =
          choices.length > 0 &&
          (detail.has_same_rich_content_for_all_variants === false ||
            choices.some((o) => o.rich_content?.length));
        objects.details[product.id] = {
          files,
          richContent: Boolean(
            detail.rich_content?.length || choices.some((o) => o.rich_content?.length),
          ),
          embedded: embeddedFileIds(detail.rich_content ?? []),
          ...(perOption
            ? {
                optionEmbeds: Object.fromEntries(
                  choices.map((o) => [o.name, embeddedFileIds(o.rich_content ?? [])]),
                ),
              }
            : {}),
        };
      } catch (error) {
        failures.push({ kind: `product ${product.id}`, message: message(error) });
      }
    }
    try {
      for (const code of await client.list<GumroadOfferCode>(
        `${path}/offer_codes`,
        "offer_codes",
      )) {
        const seen = codes.get(code.id) ?? { code, productIds: [] };
        if (!seen.productIds.includes(product.id)) seen.productIds.push(product.id);
        codes.set(code.id, seen);
      }
    } catch (error) {
      failures.push({ kind: `offer codes of product ${product.id}`, message: message(error) });
    }
  }
  objects.offerCodes = [...codes.values()];
  return { objects, failures };
}
