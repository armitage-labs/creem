import * as components from "creem/models/components";
import type { CreemCatalog } from "../migration/catalog";
import type { MigrationPlan, MigrationRequest } from "../migration/plan";
import {
  MIGRATION_REPORT_SCHEMA,
  MIGRATION_REPORT_VERSION,
  newItem,
  summarize,
  type MigrationItem,
  type MigrationReport,
  type MigrationSummary,
} from "../migration/report";
import { CATALOG_FILE_VERSION, type CatalogKind } from "./file";

/**
 * ENG-4650: reads a catalog file (`creem.catalog.json`) into the plan the
 * migrators' check and writer take. Each entry is its kind's keyed upsert, so
 * the file means what the upsert means: a field left out stays as stored, and
 * a store item the file does not name is left alone.
 */

type Wire = Record<string, unknown>;
const isWire = (value: unknown): value is Wire =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const SECTIONS = ["meters", "products", "product_groups", "discounts"] as const;
type Section = (typeof SECTIONS)[number];
const KIND_OF: Record<Section, CatalogKind> = {
  meters: "meter",
  products: "product",
  product_groups: "product_group",
  discounts: "discount",
};

/** One thing wrong with the file, found before any request. */
export interface CatalogFileProblem {
  /** Where: `products[2]` or `products[2].price`; empty for the file itself. */
  path: string;
  message: string;
}

/** The file can't be read as a catalog file. Nothing was sent. */
export class CatalogFileError extends Error {
  constructor(readonly problems: CatalogFileProblem[]) {
    super(
      `The catalog file has ${problems.length} problem${problems.length === 1 ? "" : "s"}: ${problems
        .slice(0, 3)
        .map((p) => (p.path ? `${p.path}: ${p.message}` : p.message))
        .join(" ")}${problems.length > 3 ? " …" : ""}`,
    );
    this.name = "CatalogFileError";
  }
}

/** The file's entries as the SDK's request types. A kind the file leaves out is `undefined`. */
export interface ParsedCatalogFile {
  meters?: components.CreateMeterApiRequestDto[];
  products?: components.CreateProductRequestEntity[];
  productGroups?: components.CreateProductGroupRequestEntity[];
  discounts?: components.CreateDiscountRequestEntity[];
}

interface Codec<T> {
  inbound: { parse(value: unknown): T };
  outbound: { parse(value: T): unknown };
}
const CODECS = {
  meters: {
    inbound: components.CreateMeterApiRequestDto$inboundSchema,
    outbound: components.CreateMeterApiRequestDto$outboundSchema,
  } as Codec<components.CreateMeterApiRequestDto>,
  products: {
    inbound: components.CreateProductRequestEntity$inboundSchema,
    outbound: components.CreateProductRequestEntity$outboundSchema,
  } as Codec<components.CreateProductRequestEntity>,
  product_groups: {
    inbound: components.CreateProductGroupRequestEntity$inboundSchema,
    outbound: components.CreateProductGroupRequestEntity$outboundSchema,
  } as Codec<components.CreateProductGroupRequestEntity>,
  discounts: {
    inbound: components.CreateDiscountRequestEntity$inboundSchema,
    outbound: components.CreateDiscountRequestEntity$outboundSchema,
  } as Codec<components.CreateDiscountRequestEntity>,
};

function schemaProblems(error: unknown, at: string): CatalogFileProblem[] {
  const issues = (error as { issues?: { path: (string | number)[]; message: string }[] }).issues;
  if (!Array.isArray(issues) || !issues.length)
    return [{ path: at, message: error instanceof Error ? error.message : String(error) }];
  return issues.map((issue) => ({
    path: issue.path.reduce<string>(
      (path, part) => (typeof part === "number" ? `${path}[${part}]` : `${path}.${part}`),
      at,
    ),
    message: `${issue.message}.`,
  }));
}

/**
 * Fields of `written` that `kept` lacks, at any depth. The request schemas
 * drop a field they don't know, so a misspelt one would be ignored silently.
 */
function droppedFields(written: unknown, kept: unknown, at: string): string[] {
  if (Array.isArray(written))
    return written.flatMap((member, index) =>
      droppedFields(member, Array.isArray(kept) ? kept[index] : undefined, `${at}[${index}]`),
    );
  if (!isWire(written)) return [];
  if (!isWire(kept)) return [];
  return Object.entries(written).flatMap(([field, value]) =>
    field in kept ? droppedFields(value, kept[field], `${at}.${field}`) : [`${at}.${field}`],
  );
}

/**
 * Parses the file's text. Every entry must be a valid request body of its
 * kind's keyed upsert with an `external_id`, and a key is used once per kind.
 * Throws `CatalogFileError` with every problem found.
 */
export function parseCatalogFile(text: string): ParsedCatalogFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new CatalogFileError([
      { path: "", message: `Not valid JSON (${error instanceof Error ? error.message : error}).` },
    ]);
  }
  if (!isWire(raw))
    throw new CatalogFileError([{ path: "", message: "The file must be a JSON object." }]);
  const problems: CatalogFileProblem[] = [];
  if (raw.version !== CATALOG_FILE_VERSION)
    problems.push({
      path: "version",
      message: `Must be ${CATALOG_FILE_VERSION}; this CLI reads no other version.`,
    });
  // `$schema` is for editors: it names the file's JSON Schema, and the CLI doesn't read it.
  if (raw.$schema !== undefined && typeof raw.$schema !== "string")
    problems.push({ path: "$schema", message: "Must be a string: the address of the schema." });
  for (const field of Object.keys(raw))
    if (
      field !== "version" &&
      field !== "$schema" &&
      !(SECTIONS as readonly string[]).includes(field)
    )
      problems.push({
        path: field,
        message: `Unknown section. The file has ${SECTIONS.join(", ")}.`,
      });

  const read = <T>(section: Section): T[] | undefined => {
    const entries = raw[section];
    if (entries === undefined) return undefined;
    if (!Array.isArray(entries)) {
      problems.push({ path: section, message: "Must be an array of entries." });
      return undefined;
    }
    const codec = CODECS[section] as Codec<T>;
    const seen = new Map<string, number>();
    const parsed: T[] = [];
    entries.forEach((entry: unknown, index) => {
      const at = `${section}[${index}]`;
      if (!isWire(entry)) {
        problems.push({ path: at, message: "Must be an object." });
        return;
      }
      const key = entry.external_id;
      if (typeof key !== "string" || !key.trim()) {
        problems.push({
          path: `${at}.external_id`,
          message: "Required: an entry is matched to the store's item by its key.",
        });
        return;
      }
      const first = seen.get(key);
      if (first !== undefined) {
        problems.push({
          path: `${at}.external_id`,
          message: `The key ${key} is already used by ${section}[${first}].`,
        });
        return;
      }
      seen.set(key, index);
      let value: T;
      try {
        value = codec.inbound.parse(entry);
      } catch (error) {
        problems.push(...schemaProblems(error, at));
        return;
      }
      const dropped = droppedFields(entry, codec.outbound.parse(value), at);
      if (dropped.length) {
        for (const path of dropped)
          problems.push({ path, message: `Not a field of a ${KIND_OF[section]} request.` });
        return;
      }
      parsed.push(value);
    });
    return parsed;
  };

  const file: ParsedCatalogFile = {
    meters: read("meters"),
    products: read("products"),
    productGroups: read("product_groups"),
    discounts: read("discounts"),
  };
  if (problems.length) throw new CatalogFileError(problems);
  return file;
}

/** A store item of a kind the file has, which the file does not name. */
export interface CatalogItemNotInFile {
  kind: CatalogKind;
  id: string;
  key: string | null;
  name: string;
}

export interface CatalogFilePlan {
  plan: MigrationPlan;
  notInFile: CatalogItemNotInFile[];
}

/**
 * The plan of a parsed file against the store's catalog: one keyed upsert per
 * entry, in dependency order (meters, products, product groups, discounts).
 * An entry is `create` when no store item has its key; Creem's check says
 * whether the others change.
 *
 * A product group or discount may name a stored product the file doesn't
 * list. The writer only knows the file's products by key, so such a product
 * is named by its id here; a key that neither the file nor the store has
 * fails the entry before any request.
 */
export function planCatalogFile(file: ParsedCatalogFile, catalog: CreemCatalog): CatalogFilePlan {
  const requests: MigrationRequest[] = [];
  const items: MigrationItem[] = [];
  const notInFile: CatalogItemNotInFile[] = [];

  const add = (
    kind: CatalogKind,
    key: string,
    name: string,
    stored: { id: string } | undefined,
    request: MigrationRequest,
  ): MigrationItem => {
    const item = newItem({
      kind,
      key,
      name,
      source: { type: "catalog_file", id: key },
      action: stored ? "update" : "create",
      status: "pending",
      creem_id: stored?.id ?? null,
    });
    items.push(item);
    requests.push(request);
    return item;
  };
  const leftAlone = (
    kind: CatalogKind,
    stored: { id: string; externalId?: string | null; name?: string | null }[],
    listed: Set<string>,
  ) => {
    for (const one of stored)
      if (!one.externalId || !listed.has(one.externalId))
        notInFile.push({
          kind,
          id: one.id,
          key: one.externalId ?? null,
          name: one.name ?? "",
        });
  };
  const byKey = <T extends { externalId?: string | null }>(stored: T[]) =>
    new Map(stored.flatMap((one) => (one.externalId ? [[one.externalId, one] as const] : [])));

  if (file.meters) {
    const stored = byKey(catalog.meters ?? []);
    for (const meter of file.meters) {
      const key = meter.externalId as string;
      add("meter", key, meter.name ?? key, stored.get(key), {
        type: "upsert_meter",
        key,
        request: { createMeterApiRequestDto: meter },
      });
    }
    leftAlone("meter", catalog.meters ?? [], new Set(file.meters.map((m) => m.externalId ?? "")));
  }

  const storedProducts = byKey(catalog.products);
  const fileProducts = new Set((file.products ?? []).map((p) => p.externalId ?? ""));
  if (file.products) {
    for (const product of file.products) {
      const key = product.externalId as string;
      add("product", key, product.name ?? key, storedProducts.get(key), {
        type: "upsert_product",
        key,
        request: { createProductRequestEntity: product },
      });
    }
    leftAlone("product", catalog.products, fileProducts);
  }

  /** Fails an entry that names product keys nobody has; the check skips a failed item. */
  const unknownProducts = (item: MigrationItem, keys: string[]) => {
    if (!keys.length) return;
    item.status = "failed";
    item.error = {
      code: "reference_not_found",
      message: `It names ${keys.length === 1 ? "a product key" : "product keys"} that neither the file nor the store has: ${keys.join(", ")}.`,
      status: null,
      hint: "Add the product to the file, or correct the key.",
    };
  };

  if (file.productGroups) {
    const stored = byKey(catalog.productGroups);
    for (const group of file.productGroups) {
      const key = group.externalId as string;
      const unknown: string[] = [];
      const body = structuredClone(group);
      if (body.products) {
        body.products = body.products.map((member) => {
          if (!("externalId" in member) || fileProducts.has(member.externalId)) return member;
          const product = storedProducts.get(member.externalId);
          if (product) return { id: product.id };
          unknown.push(member.externalId);
          return member;
        });
      }
      const item = add("product_group", key, group.name ?? key, stored.get(key), {
        type: "upsert_product_group",
        key,
        request: { createProductGroupRequestEntity: body },
      });
      if (group.products)
        item.members = group.products.map((m) => ("externalId" in m ? m.externalId : m.id));
      unknownProducts(item, unknown);
    }
    leftAlone(
      "product_group",
      catalog.productGroups,
      new Set(file.productGroups.map((g) => g.externalId ?? "")),
    );
  }

  if (file.discounts) {
    const stored = byKey(catalog.discounts);
    for (const discount of file.discounts) {
      const key = discount.externalId as string;
      const unknown: string[] = [];
      const body = structuredClone(discount);
      if (body.appliesToProductExternalIds) {
        const inFile: string[] = [];
        const ids = [...(body.appliesToProducts ?? [])];
        for (const productKey of body.appliesToProductExternalIds) {
          const product = storedProducts.get(productKey);
          if (fileProducts.has(productKey)) inFile.push(productKey);
          else if (product) ids.push(product.id);
          else unknown.push(productKey);
        }
        if (ids.length) body.appliesToProducts = ids;
        if (inFile.length) body.appliesToProductExternalIds = inFile;
        else delete body.appliesToProductExternalIds;
      }
      const item = add("discount", key, discount.name ?? key, stored.get(key), {
        type: "upsert_discount",
        key,
        request: { createDiscountRequestEntity: body },
      });
      unknownProducts(item, unknown);
    }
    leftAlone(
      "discount",
      catalog.discounts,
      new Set(file.discounts.map((d) => d.externalId ?? "")),
    );
  }

  const productGroupOf: MigrationPlan["productGroupOf"] = {};
  for (const group of catalog.productGroups)
    for (const member of group.products)
      productGroupOf[member.id] = { id: group.id, externalId: group.externalId ?? null };

  const report: MigrationReport = {
    schema: MIGRATION_REPORT_SCHEMA,
    version: MIGRATION_REPORT_VERSION,
    source: { provider: "catalog_file", store_id: "", store_name: "", currency: null },
    mode: "plan",
    summary: summarize(items),
    items,
    proposals: [],
    not_migrated: [],
    fetch_failures: [],
  };
  return { plan: { requests, report, answerErrors: [], productGroupOf }, notInFile };
}

/** One entry of the file in a report. */
export interface CatalogFileReportItem {
  kind: CatalogKind;
  key: string;
  name: string;
  /** What Creem's check answered (`validate`) or the run did (`apply`). */
  action: "create" | "update" | "unchanged";
  /** `validate`: `failed` when the entry is refused. `apply`: `done`, `failed`, or `pending` when the run didn't reach it. */
  status: "pending" | "done" | "failed" | null;
  creem_id: string | null;
  /** The fields an `update` changes. */
  changes: string[];
  warnings: { code: string; message: string }[];
  error: { code: string; message: string; status: number | null; hint: string | null } | null;
}

/** What `creem catalog validate` and `creem catalog apply` print with `--json`. */
export interface CatalogFileReport {
  file: string;
  environment: string;
  /** `validate`: nothing was written. `apply`: the writes were sent. */
  mode: "validate" | "apply";
  summary: MigrationSummary;
  items: CatalogFileReportItem[];
  not_in_file: CatalogItemNotInFile[];
}

/** The check and the writer word their hints for a migration; a file's report says "the command". */
const worded = (text: string): string =>
  text
    .replace(/Re-run the migration/g, "Run the command again")
    .replace(/run the migration again/g, "run the command again")
    .replace(/the migration/g, "the command")
    .replace(/the migrator/g, "the CLI");

export function catalogFileReport(
  report: MigrationReport,
  about: Pick<CatalogFileReport, "file" | "environment" | "mode" | "not_in_file">,
): CatalogFileReport {
  return {
    ...about,
    summary: report.summary,
    items: report.items.map((item) => ({
      kind: item.kind as CatalogKind,
      key: item.key,
      name: item.name,
      action: item.action === "skip" ? "unchanged" : item.action,
      status: item.status,
      creem_id: item.creem_id,
      changes: item.changes,
      warnings: item.warnings.map((w) => ({ code: w.code, message: worded(w.message) })),
      error: item.error && {
        ...item.error,
        message: worded(item.error.message),
        hint: item.error.hint && worded(item.error.hint),
      },
    })),
  };
}
