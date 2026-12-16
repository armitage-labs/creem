import type { Creem } from "creem";
import type * as components from "creem/models/components";
import { CliError, describeError } from "../errors";
import { isRecord } from "../operation";
import { describeCause, mayHaveWritten } from "./pairing";

/**
 * `POST /v1/catalog/promote` from the CLI (ENG-2437, ADR catalog-as-code
 * § 2.10): one run over every page, and what its items say.
 */

export type PromoteItem = components.CatalogPromoteItemResponseDto;
export type PromoteSummary = components.CatalogPromoteSummaryResponseDto;
export type PromoteSelect = components.CatalogPromoteSelectRequestDto;

/** One promote run, every page together. */
export interface PromoteReport {
  runId: string;
  dryRun: boolean;
  /** The counts of every page, added up. */
  summary: PromoteSummary;
  items: PromoteItem[];
  /** The check before the real run's first write, as its last page answered it; null on a dry run. */
  validation: components.CatalogPromoteValidationResponseDto | null;
}

export interface PromoteRequest {
  select?: PromoteSelect | undefined;
  force?: boolean | undefined;
}

/**
 * The results that leave the catalog unfinished: the exit code is 4 when an
 * item ends with one, or ends `not_written` for a reason promoting again can
 * fix (see {@link isUnfinished}).
 */
export const UNFINISHED_RESULTS = ["failed", "conflict", "blocked", "needs_key"] as const;

/**
 * A `not_written` that stays so by design, which promoting again doesn't
 * change: an archived test item live never had, or an expired test discount
 * live has no discount with its code for (named by id; `"all"` leaves it out).
 */
const SETTLED_NOT_WRITTEN = ["archived_not_in_live", "expired_not_in_live"];

export const emptySummary = (): PromoteSummary => ({
  created: 0,
  updated: 0,
  unchanged: 0,
  needsKey: 0,
  conflict: 0,
  failed: 0,
  blocked: 0,
  notWritten: 0,
});

/** Creem answered a dry run as a real run (Q59): it may have written. */
export class PromoteDryRunIgnoredError extends CliError {
  constructor(where: string, answered: unknown) {
    super(
      `Creem answered the promote dry run with ${where} ${JSON.stringify(answered ?? null)} instead of true, so it may have written to live. The command stopped; no further page was requested.`,
      1,
      "Check the live catalog in the dashboard, and the API version, before running promote again.",
    );
    this.name = "PromoteDryRunIgnoredError";
  }
}

/** What a run that stopped mid-way got: its pages so far, and the cursor of the page that failed. */
export interface InterruptedPromoteReport extends PromoteReport {
  cursor: string;
}

const statusOf = (error: unknown): number | null =>
  isRecord(error) && typeof error.statusCode === "number" ? error.statusCode : null;

/**
 * A page after the first failed: the run already has a `run_id` and results,
 * which the command prints before it stops. A timeout, a 5xx or a dropped
 * connection exits 4; a 401 or 403 keeps exit 3, and a 429 its `Retry-After`
 * (the error carries the page's status and headers).
 */
export class PromoteInterruptedError extends CliError {
  readonly statusCode: number | undefined;
  readonly headers: Headers | undefined;
  constructor(
    readonly report: InterruptedPromoteReport,
    readonly pageError: unknown,
  ) {
    const status = statusOf(pageError);
    const again = report.dryRun
      ? "promote again: the dry run starts over and writes nothing."
      : "promote again; items already written answer `unchanged`.";
    super(
      `${report.dryRun ? "The promote dry run" : "The promote run"} ${report.runId} stopped after ${report.items.length === 1 ? "1 item" : `${report.items.length} items`}: the next page failed (${describeCause(pageError)}).`,
      status === 401 || status === 403 ? 3 : 4,
      status === 401 || status === 403
        ? `Check the live key (CREEM_LIVE_API_KEY) and its scopes, then ${again}`
        : status === 429
          ? `Wait for Retry-After, then ${again}`
          : `${again[0].toUpperCase()}${again.slice(1)}`,
    );
    this.name = "PromoteInterruptedError";
    this.statusCode = status ?? undefined;
    const headers = isRecord(pageError) ? pageError.headers : undefined;
    this.headers = headers instanceof Headers ? headers : undefined;
  }
}

/**
 * The real run's first page got no clear answer (a timeout, a 5xx): there is
 * no `run_id` yet, but the page may have written. The error keeps its exit
 * code, status and message; its suggestion says how to see what live has now.
 */
export class PromoteFirstPageError extends CliError {
  readonly statusCode: number | undefined;
  readonly body: unknown;
  readonly headers: unknown;
  constructor(readonly pageError: unknown) {
    super(
      pageError instanceof Error ? pageError.message : String(pageError),
      describeError(pageError).exitCode,
      "The run's first page may have written before its answer was lost. Run creem catalog promote --dry-run to see what live has now, then promote again; items already written answer `unchanged`.",
    );
    this.name = "PromoteFirstPageError";
    this.statusCode = statusOf(pageError) ?? undefined;
    this.body = isRecord(pageError) ? pageError.body : undefined;
    this.headers = isRecord(pageError) ? pageError.headers : undefined;
  }
}

const firstPageError = (error: unknown) =>
  mayHaveWritten(error) ? new PromoteFirstPageError(error) : error;

/** A dry-run page whose answer isn't a dry run, or whose item's write wasn't one. */
function assertDryRun(page: components.CatalogPromoteResponseDto): void {
  if (page.dryRun !== true) throw new PromoteDryRunIgnoredError("dry_run", page.dryRun);
  for (const item of page.items) {
    const writeResult = item.writeResult;
    if (writeResult !== undefined && writeResult.dry_run !== true)
      throw new PromoteDryRunIgnoredError(
        `write_result.dry_run on ${item.testId}`,
        writeResult.dry_run,
      );
  }
}

/**
 * Runs promote on live until `next_cursor` is null, sending the same `select`,
 * `dry_run` and `force` on every page. A dry run stops at the first page that
 * isn't one.
 */
export async function runPromote(
  live: Creem,
  request: PromoteRequest,
  dryRun: boolean,
  options: { timeoutMs?: number } = {},
): Promise<PromoteReport> {
  const summary = emptySummary();
  const items: PromoteItem[] = [];
  let validation: PromoteReport["validation"] = null;
  let runId = "";
  let cursor: string | null = null;
  do {
    let page: components.CatalogPromoteResponseDto;
    try {
      page = await live.catalog.promote(
        {
          ...(dryRun ? { dryRun: true } : {}),
          catalogPromoteRequestDto: {
            ...(request.select !== undefined ? { select: request.select } : {}),
            ...(request.force ? { force: true } : {}),
            ...(cursor !== null ? { cursor } : {}),
          },
        },
        { timeoutMs: options.timeoutMs, retries: { strategy: "none" } },
      );
    } catch (error) {
      // The first page failed: there is no run yet, so the error is the whole story,
      // except that a real run's page may have written before its answer was lost.
      if (cursor === null) throw dryRun ? error : firstPageError(error);
      throw new PromoteInterruptedError(
        { runId, dryRun, summary, items, validation, cursor },
        error,
      );
    }
    if (dryRun) assertDryRun(page);
    runId = page.runId;
    items.push(...page.items);
    for (const key of Object.keys(summary) as (keyof PromoteSummary)[])
      summary[key] += page.summary[key];
    if (page.validation !== null) validation = page.validation;
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { runId, dryRun, summary, items, validation };
}

export const isUnfinished = (item: PromoteItem): boolean =>
  (UNFINISHED_RESULTS as readonly string[]).includes(item.result) ||
  (item.result === "not_written" && !SETTLED_NOT_WRITTEN.includes(item.error?.code ?? ""));

/**
 * A keyed item without a live match that has same-name live items, so its key
 * may have been renamed in test: its write carries the `possible_rename`
 * warning, or a guard refused its write (`conflict`) and the item came back
 * with candidates instead (a renamed group whose live namesake still holds its
 * products answers `409` `product_already_grouped`, with no `write_result`).
 */
export const isPossibleRename = (item: PromoteItem): boolean =>
  hasRenameWarning(item) || isRefusedRename(item);

const hasRenameWarning = (item: PromoteItem): boolean =>
  Array.isArray(item.writeResult?.warnings) &&
  item.writeResult.warnings.some(
    (warning: unknown) =>
      typeof warning === "object" &&
      warning !== null &&
      (warning as { code?: unknown }).code === "possible_rename",
  );

/**
 * A possible rename whose write a guard refused (`conflict`), so creating it
 * in live isn't an option. A `failed` write (a `400`, a `5xx`) is an error to
 * fix, not a rename, candidates or not.
 */
export const isRefusedRename = (item: PromoteItem): boolean =>
  item.liveId == null && item.result === "conflict" && (item.candidates?.length ?? 0) > 0;

/** The `live_metadata_not_in_test` conflict's live-only keys (Q102); empty for any other item. */
export function liveOnlyMetadataKeys(item: PromoteItem): string[] {
  if (item.result !== "conflict" || item.error?.code !== "live_metadata_not_in_test") return [];
  const keys: unknown = item.error.details?.keys;
  return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
}

/**
 * `--select`'s kinds, spelled as the CLI names them (`creem product-groups`),
 * and the `select` field each one sets.
 */
const SELECT_KINDS: Record<string, keyof PromoteSelect> = {
  meters: "meters",
  products: "products",
  "product-groups": "productGroups",
  discounts: "discounts",
};

/** A promote item's kind as `select` names it. */
const SELECT_FIELD_OF_ITEM: Record<string, keyof PromoteSelect> = {
  meter: "meters",
  product: "products",
  product_group: "productGroups",
  discount: "discounts",
};

/** The most test ids one kind's select takes (the backend's `MAX_PROMOTE_SELECTED_IDS`). */
const MAX_SELECTED_IDS = 1000;

/**
 * The select that promotes what a run took, minus the items `leaveOut` names
 * (ENG-3551): a kind without such an item keeps what the sent select named
 * (`all` for every kind when none was sent); a kind with one lists its other
 * items by id (from the run's items when it took `all`), and is left out when
 * none is left. Null when no kind is left, or when a kind would list more ids
 * than Creem takes (it would answer `400`).
 */
export function selectLeavingOut(
  select: PromoteSelect | undefined,
  items: readonly PromoteItem[],
  leaveOut: ReadonlySet<string>,
): PromoteSelect | null {
  const out: PromoteSelect = {};
  for (const field of Object.values(SELECT_KINDS)) {
    const sent = select === undefined ? "all" : select[field];
    if (sent === undefined || sent === null) continue;
    const ofKind = items.filter((i) => SELECT_FIELD_OF_ITEM[i.kind] === field);
    if (!ofKind.some((i) => leaveOut.has(i.testId))) {
      out[field] = sent;
      continue;
    }
    const ids = (sent === "all" ? ofKind.map((i) => i.testId) : sent).filter(
      (id) => !leaveOut.has(id),
    );
    const unique = [...new Set(ids)];
    if (unique.length > MAX_SELECTED_IDS) return null;
    if (unique.length) out[field] = unique;
  }
  return Object.keys(out).length ? out : null;
}

/** A select as `--select` flags, in the order the CLI names the kinds. */
export function selectFlags(select: PromoteSelect): string {
  return Object.entries(SELECT_KINDS)
    .filter(([, field]) => select[field] !== undefined && select[field] !== null)
    .map(([cli, field]) => {
      const value = select[field]!;
      return `--select ${cli}=${Array.isArray(value) ? value.join(",") : value}`;
    })
    .join(" ");
}

/** A request as `--data` takes it (camelCase select), quoted for a shell. */
export const dataFlag = (request: PromoteRequest): string =>
  `--data '${JSON.stringify({ select: request.select, ...(request.force ? { force: true } : {}) })}'`;

/** The write scope each kind needs on top of `products:write` (the backend's `CATALOG_WRITE_SCOPES`). */
const KIND_SCOPES: Record<keyof PromoteSelect, string> = {
  meters: "meters:write",
  products: "products:write",
  productGroups: "products:write",
  discounts: "discounts:write",
};

/**
 * A `403` on promote that names the write scopes the live key lacks
 * (ENG-3551): without `--select` promote takes every kind, so it needs
 * `discounts:write` too. The suggestion names the select of the kinds the key
 * can still promote. Keeps the error's status, body and headers.
 */
export class PromoteScopeError extends CliError {
  readonly statusCode: number | undefined;
  readonly body: unknown;
  readonly headers: unknown;
  constructor(
    readonly pageError: unknown,
    suggestion: string,
  ) {
    super(pageError instanceof Error ? pageError.message : String(pageError), 3, suggestion);
    this.name = "PromoteScopeError";
    this.statusCode = statusOf(pageError) ?? undefined;
    this.body = isRecord(pageError) ? pageError.body : undefined;
    this.headers = isRecord(pageError) ? pageError.headers : undefined;
  }
}

/**
 * The error as a {@link PromoteScopeError} when it is a `403` whose message
 * names missing write scopes and some sent kinds need none of them; else the
 * error as it is.
 */
export function scopeError(error: unknown, request: PromoteRequest, viaData: boolean): unknown {
  if (statusOf(error) !== 403) return error;
  const message = describeError(error).result.error.message;
  const missing = new Set(message.match(/\b[a-z_]+:write\b/g) ?? []);
  if (!missing.size || missing.has("products:write")) return error;
  const select: PromoteSelect = {};
  for (const field of Object.values(SELECT_KINDS)) {
    const sent = request.select === undefined ? "all" : request.select[field];
    if (sent !== undefined && sent !== null && !missing.has(KIND_SCOPES[field]))
      select[field] = sent;
  }
  if (!Object.keys(select).length) return error;
  const scopes = [...missing].join(" and ");
  const way = viaData ? dataFlag({ ...request, select }) : selectFlags(select);
  return new PromoteScopeError(
    error,
    `The live key (CREEM_LIVE_API_KEY) lacks ${scopes}${request.select === undefined ? ", which promote needs when it takes every kind (no --select)" : ""}. Add ${missing.size === 1 ? "it" : "them"} to the key, or promote only the kinds it covers: ${way}.`,
  );
}
export const cliKindOf = (kind: string): string => kind.replace("_", "-");

/** Parses `--select <kind>=all|<id>,<id>` values into promote's `select`. */
export function parseSelect(values: string[] | undefined): PromoteSelect | undefined {
  if (!values?.length) return undefined;
  const select: PromoteSelect = {};
  for (const value of values) {
    const match = /^([a-z-]+)=(.+)$/.exec(value);
    if (!match || !Object.hasOwn(SELECT_KINDS, match[1]))
      throw new CliError(
        `Invalid --select ${value}.`,
        2,
        "Use --select meters=all, --select products=all, --select product-groups=all or --select discounts=all, or a kind with test ids: --select products=<test id>,<test id>.",
      );
    const kind = SELECT_KINDS[match[1]];
    const ids = match[2]
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (select[kind] !== undefined)
      throw new CliError(`--select ${match[1]} is given twice.`, 2, "Give each kind once.");
    select[kind] = ids.length === 1 && ids[0] === "all" ? "all" : ids;
  }
  return select;
}
