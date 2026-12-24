import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { redact } from "../../errors";
import type { FileDigest, FetchFailure } from "../lemon-squeezy/source";

/**
 * The Dodo Payments side of `creem migrate dodo`: the Dodo Payments API types
 * the migrator reads, and a read-only client. The API key stays on the
 * merchant's machine; it is only ever sent to the Dodo Payments API host.
 *
 * Field notes (the API reference and its official TypeScript SDK, checked
 * against a test-mode account): objects have no lookup key, so Dodo ids (`pdt_…`,
 * `dsc_…`, `pdc_…`, `mtr_…`, `ent_…`) are the keys. A product has exactly one
 * price: one-time, recurring or usage-based. The product list is a summary:
 * the full price, entitlements, license-key settings, add-ons and collection
 * come from `GET /products/{id}`, which also resolves each attached file to a
 * short-lived download URL. A product carries no archived flag; the list
 * returns the active products, or only the archived ones with
 * `archived=true`. Intervals are capitalised (`Month`). Discount `amount` is
 * in basis points; a flat discount's deduction is `max_amount_possible` of
 * its per-currency rows. Lists page with `page_number` (from 0) and
 * `page_size`, answer `{ items }` without a total, and end with an empty page.
 */

export type DodoInterval = "Day" | "Week" | "Month" | "Year";

export interface DodoOneTimePrice {
  type: "one_time_price";
  currency: string;
  price: number;
  discount?: number;
  discount_bps?: number | null;
  pay_what_you_want?: boolean;
  purchasing_power_parity?: boolean;
  suggested_price?: number | null;
  tax_inclusive?: boolean | null;
}

export interface DodoRecurringPrice {
  type: "recurring_price";
  currency: string;
  price: number;
  payment_frequency_count: number;
  payment_frequency_interval: DodoInterval;
  subscription_period_count: number;
  subscription_period_interval: DodoInterval;
  discount?: number;
  discount_bps?: number | null;
  purchasing_power_parity?: boolean;
  tax_inclusive?: boolean | null;
  trial_amount?: number | null;
  trial_apply_discounts?: boolean | null;
  trial_period_days?: number;
}

/** A meter on a usage-based price (`AddMeterToPrice`). */
export interface DodoPriceMeter {
  meter_id: string;
  credit_entitlement_id?: string | null;
  free_threshold?: number | null;
  measurement_unit?: string | null;
  name?: string | null;
  /** Minor units per meter unit: a number, or a decimal string in older answers. */
  price_per_unit?: number | string | null;
}

export interface DodoUsageBasedPrice {
  type: "usage_based_price";
  currency: string;
  fixed_price: number;
  payment_frequency_count: number;
  payment_frequency_interval: DodoInterval;
  subscription_period_count: number;
  subscription_period_interval: DodoInterval;
  discount?: number;
  discount_bps?: number | null;
  meters?: DodoPriceMeter[] | null;
  purchasing_power_parity?: boolean;
  tax_inclusive?: boolean | null;
  usage_threshold_amount?: number | null;
}

export type DodoPrice = DodoOneTimePrice | DodoRecurringPrice | DodoUsageBasedPrice;

/** A file of a digital-files payload, without its download URL once read. */
export interface DodoFile {
  file_id: string;
  filename: string;
  content_type?: string | null;
  file_size?: number | null;
  /** Short-lived presigned URL: used once to download, then removed. */
  download_url?: string;
  expires_in?: number;
}

export interface DodoDigitalFiles {
  files: DodoFile[];
  external_url?: string | null;
  instructions?: string | null;
}

export interface DodoLicenseKeyConfig {
  activation_message?: string | null;
  activations_limit?: number | null;
  duration_count?: number | null;
  duration_interval?: DodoInterval | null;
  fulfillment_mode?: "auto" | "manual" | null;
}

export interface DodoEntitlement {
  id: string;
  name: string;
  description?: string | null;
  integration_type: string;
  /** `{ digital_files }` for `digital_files`; the license-key config for `license_key`. */
  integration_config: Record<string, unknown>;
}

export interface DodoProduct {
  product_id: string;
  business_id: string;
  brand_id?: string;
  name?: string | null;
  description?: string | null;
  image?: string | null;
  is_recurring: boolean;
  price: DodoPrice | null;
  tax_category: string;
  metadata?: Record<string, unknown>;
  entitlements?: DodoEntitlement[];
  credit_entitlements?: unknown[];
  addons?: string[] | null;
  license_key_enabled?: boolean;
  license_key_activation_message?: string | null;
  license_key_activations_limit?: number | null;
  license_key_duration?: { count: number; interval: DodoInterval } | null;
  digital_product_delivery?: DodoDigitalFiles | null;
  pricing_mode?: "by_currency" | "by_country" | null;
  product_collection_id?: string | null;
  receipt_note?: string | null;
}

/**
 * A product of `GET /products`: the summary the list returns. It carries the
 * full price as `price_detail` (`price` is the amount) and the entitlements,
 * but not the add-ons, the collection or the deprecated license-key and
 * delivery fields.
 */
export interface DodoProductSummary {
  product_id: string;
  business_id?: string;
  brand_id?: string;
  name?: string | null;
  description?: string | null;
  image?: string | null;
  is_recurring?: boolean;
  tax_category?: string;
  price_detail?: DodoPrice | null;
  metadata?: Record<string, unknown>;
  entitlements?: DodoEntitlement[];
  pricing_mode?: "by_currency" | "by_country" | null;
}

/**
 * An archived product, from its list summary: `GET /products/{id}` answers
 * 404 for an archived product, so the summary is all the API gives.
 */
export function productOfSummary(summary: DodoProductSummary): DodoProduct {
  return {
    product_id: summary.product_id,
    business_id: summary.business_id ?? "",
    brand_id: summary.brand_id,
    name: summary.name,
    description: summary.description,
    image: summary.image,
    is_recurring: summary.is_recurring ?? summary.price_detail?.type !== "one_time_price",
    price: summary.price_detail ?? null,
    tax_category: summary.tax_category ?? "",
    metadata: summary.metadata,
    entitlements: summary.entitlements,
    pricing_mode: summary.pricing_mode,
  };
}

export interface DodoMeterFilterCondition {
  key: string;
  operator: string;
  value: string | number | boolean;
}
export interface DodoMeterFilter {
  conjunction: "and" | "or";
  clauses: (DodoMeterFilterCondition | DodoMeterFilter)[];
}
export interface DodoMeter {
  id: string;
  name: string;
  event_name: string;
  measurement_unit: string;
  description?: string | null;
  aggregation: { type: "count" | "sum" | "max" | "last"; key?: string | null };
  filter?: DodoMeterFilter | null;
}

export interface DodoDiscount {
  discount_id: string;
  code: string;
  name?: string | null;
  type: "flat" | "percentage";
  /** Basis points: 540 is 5.4%. */
  amount: number;
  currency_options?: {
    currency: string;
    is_default: boolean;
    minimum_subtotal: number;
    max_amount_possible?: number | null;
  }[];
  customer_eligibility: "any" | "first_time" | "existing" | "specific";
  expires_at?: string | null;
  starts_at?: string | null;
  usage_limit?: number | null;
  per_customer_usage_limit?: number | null;
  subscription_cycles?: number | null;
  restricted_to: string[];
  preserve_on_plan_change: boolean;
  times_used: number;
}

export interface DodoCollection {
  id: string;
  name: string;
  description?: string | null;
}

export interface DodoBusiness {
  business_id: string;
  business_name?: string | null;
  live_mode?: boolean;
}

export interface DodoObjects {
  business: DodoBusiness;
  /** Full products (`GET /products/{id}`), download URLs removed. */
  products: DodoProduct[];
  /** Ids of the products read from the archived list. */
  archived: string[];
  meters: DodoMeter[];
  discounts: DodoDiscount[];
  collections: DodoCollection[];
  /** Downloaded copies of the products' files, by Dodo file id. */
  fileDigests: Record<string, FileDigest>;
  /** Why a file couldn't be downloaded, by Dodo file id. */
  fileFailures: Record<string, string>;
}

export const DODO_HOSTS = {
  live: "https://live.dodopayments.com",
  test: "https://test.dodopayments.com",
} as const;
export type DodoMode = keyof typeof DODO_HOSTS;

export class DodoApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "DodoApiError";
  }
}

const PAGE_SIZE = 100;

export class DodoClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly delayMs: number;
  private readonly attempts: number;

  constructor(
    private readonly apiKey: string,
    options: { mode?: DodoMode; fetch?: typeof fetch; delayMs?: number; attempts?: number } = {},
  ) {
    this.baseUrl = DODO_HOSTS[options.mode ?? "live"];
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
    this.delayMs = options.delayMs ?? 500;
    this.attempts = options.attempts ?? 3;
  }

  /** A GET to the API host with retries on 429 and 5xx; errors never carry the key. */
  async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      let wait = this.delayMs * 2 ** attempt;
      try {
        const response = await this.fetcher(url, {
          method: "GET",
          headers: { Accept: "application/json", Authorization: `Bearer ${this.apiKey}` },
        });
        if (response.ok) return (await response.json()) as T;
        const text = redact(await response.text(), [this.apiKey]).slice(0, 500);
        lastError = new DodoApiError(
          `Dodo Payments API error (${response.status}) on GET ${url.pathname}: ${text}`,
          response.status,
        );
        if (response.status !== 429 && response.status < 500) break;
        const retryAfter = Number(response.headers.get("retry-after"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) wait = retryAfter * 1000;
      } catch (error) {
        lastError = new Error(
          redact(error instanceof Error ? error.message : String(error), [this.apiKey]),
        );
      }
      if (attempt < this.attempts && wait > 0)
        await new Promise((resolve) => setTimeout(resolve, wait));
    }
    throw lastError ?? new Error("Dodo Payments request failed");
  }

  /**
   * Every page of a list: `page_number` from 0 until an empty page. Items are
   * kept once by `idOf`; a later page that repeats only seen items is an
   * error, never an endless loop.
   */
  async list<T>(
    path: string,
    idOf: (item: T) => string,
    params: Record<string, string> = {},
  ): Promise<T[]> {
    const items: T[] = [];
    const seen = new Set<string>();
    for (let page = 0; ; page++) {
      const body = await this.get<{ items?: T[] }>(path, {
        ...params,
        page_number: String(page),
        page_size: String(PAGE_SIZE),
      });
      const batch = body.items ?? [];
      if (!batch.length) return items;
      const fresh = batch.filter((item) => !seen.has(idOf(item)));
      // Page 1 may repeat page 0 if the API counts pages from 1.
      if (!fresh.length && page > 1)
        throw new Error(`Dodo Payments repeated page ${page} of ${path}; the list is incomplete.`);
      for (const item of fresh) {
        seen.add(idOf(item));
        items.push(item);
      }
    }
  }

  /**
   * Downloads a file from its presigned URL to `path` and hashes it on the
   * way. The URL comes from API data, so the API key is never sent with it.
   */
  async download(url: string, path: string): Promise<{ sha256: string; size: number }> {
    const response = await this.fetcher(url, { method: "GET" });
    if (!response.ok) throw new Error(`The file download answered ${response.status}.`);
    if (!response.body) throw new Error("The file download returned no body.");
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

  /** The business, and the mode, of the API key. */
  async business(): Promise<DodoBusiness> {
    return this.get<DodoBusiness>("/me");
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The digital-files payloads of a product: the legacy delivery and each `digital_files` entitlement. */
export function digitalFilesOf(product: DodoProduct): DodoDigitalFiles[] {
  const payloads: DodoDigitalFiles[] = [];
  if (product.digital_product_delivery) payloads.push(product.digital_product_delivery);
  for (const e of product.entitlements ?? [])
    if (e.integration_type === "digital_files") {
      const files = e.integration_config.digital_files as DodoDigitalFiles | undefined;
      if (files) payloads.push(files);
    }
  return payloads;
}

/** A file name safe as one path segment of the download folder. */
const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-100);

/**
 * Reads the catalog of the API key's business: products (archived ones too
 * with `includeArchived`, each read in full), the meters their usage prices
 * name, discounts, product collections, and the products' files, downloaded
 * into `downloadDir` and hashed. Customers, subscriptions, payments, license
 * keys and webhooks are never fetched; every request is a GET.
 */
export async function fetchDodoCatalog(
  client: DodoClient,
  options: { includeArchived?: boolean; downloadDir: string; business?: DodoBusiness },
): Promise<{ objects: DodoObjects; failures: FetchFailure[] }> {
  const failures: FetchFailure[] = [];
  const objects: DodoObjects = {
    business: options.business ?? (await client.business()),
    products: [],
    archived: [],
    meters: [],
    discounts: [],
    collections: [],
    fileDigests: {},
    fileFailures: {},
  };
  const productId = (p: DodoProductSummary) => p.product_id;
  let listed: DodoProductSummary[] = [];
  try {
    listed = await client.list<DodoProductSummary>("/products", productId);
  } catch (error) {
    failures.push({ kind: "products", message: message(error) });
  }
  if (options.includeArchived) {
    try {
      const archived = await client.list<DodoProductSummary>("/products", productId, {
        archived: "true",
      });
      const active = new Set(listed.map(productId));
      for (const p of archived)
        if (!active.has(p.product_id)) {
          listed.push(p);
          objects.archived.push(p.product_id);
        }
    } catch (error) {
      failures.push({ kind: "archived products", message: message(error) });
    }
  }
  const archivedIds = new Set(objects.archived);
  for (const summary of listed) {
    if (archivedIds.has(summary.product_id)) {
      objects.products.push(productOfSummary(summary));
      continue;
    }
    try {
      objects.products.push(
        await client.get<DodoProduct>(`/products/${encodeURIComponent(summary.product_id)}`),
      );
    } catch (error) {
      failures.push({ kind: `product ${summary.product_id}`, message: message(error) });
    }
  }
  const meterIds = new Set(
    objects.products.flatMap((p) =>
      p.price?.type === "usage_based_price" ? (p.price.meters ?? []).map((m) => m.meter_id) : [],
    ),
  );
  for (const id of meterIds) {
    try {
      objects.meters.push(await client.get<DodoMeter>(`/meters/${encodeURIComponent(id)}`));
    } catch (error) {
      failures.push({ kind: `meter ${id}`, message: message(error) });
    }
  }
  try {
    objects.discounts = await client.list<DodoDiscount>("/discounts", (d) => d.discount_id);
  } catch (error) {
    failures.push({ kind: "discounts", message: message(error) });
  }
  if (objects.products.some((p) => p.product_collection_id)) {
    try {
      objects.collections = await client.list<DodoCollection>("/product-collections", (c) => c.id);
    } catch (error) {
      failures.push({ kind: "product collections", message: message(error) });
    }
  }
  // Each file once, right after the product read: its URL is short-lived.
  for (const product of objects.products)
    for (const payload of digitalFilesOf(product))
      for (const file of payload.files) {
        const url = file.download_url;
        delete file.download_url;
        delete file.expires_in;
        if (!url || objects.fileDigests[file.file_id] || objects.fileFailures[file.file_id])
          continue;
        try {
          const path = join(
            options.downloadDir,
            `${safeName(file.file_id)}-${safeName(file.filename)}`,
          );
          const digest = await client.download(url, path);
          objects.fileDigests[file.file_id] = {
            ...digest,
            contentType: file.content_type || "application/octet-stream",
            path,
          };
        } catch (error) {
          // One file that can't be downloaded skips that file, not the run.
          objects.fileFailures[file.file_id] = message(error);
        }
      }
  return { objects, failures };
}
