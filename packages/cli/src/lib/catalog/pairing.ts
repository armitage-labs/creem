import type { Creem } from "creem";
import type * as components from "creem/models/components";
import { CliError, describeError } from "../errors";
import { isRecord } from "../operation";

/**
 * Pairing a test and a live item by key (ENG-2437, ADR catalog-as-code § 2.6,
 * § 2.10): the same `external_id` on both sides is a pair. There is no pairing
 * endpoint; these are the products', meters' and product groups' own
 * `PATCH`es, through the test key on test and the live key on live. Discounts
 * are matched by their code (ENG-2435), so they are never paired by key.
 */

/** The kinds paired by key, as promote's items name them. */
export const PAIR_KINDS = ["product", "meter", "product_group"] as const;
export type PairKind = (typeof PAIR_KINDS)[number];

/** The command that reads an item of a kind; a feature is read through its product. */
const GET_COMMANDS: Record<PairKind | "feature", string> = {
  product: "creem products get",
  meter: "creem meters get",
  product_group: "creem product-groups get",
  feature: "creem products get",
};

/** A promote item's kind when it is paired by key, else null (a discount). */
export const pairKindOf = (kind: string): PairKind | null =>
  (PAIR_KINDS as readonly string[]).includes(kind) ? (kind as PairKind) : null;

/** How a kind reads in a sentence: `product group`, not `product_group`. */
export const kindLabel = (kind: PairKind): string => kind.replace("_", " ");
export type Side = "test" | "live";
export interface Clients {
  test: Creem;
  live: Creem;
}

/** One side's write of a pairing. */
export interface SideWrite {
  id: string;
  /** `created`, `updated` or `unchanged`, as the write answered it. */
  result: string;
}
export interface LinkReport {
  kind: PairKind | "feature";
  key: string;
  /** `null`: there is no live item, so only test was written. */
  live: SideWrite | null;
  test: SideWrite;
}

/**
 * A write that failed after its request may have reached Creem: a 5xx, a
 * timeout, a dropped connection, or an answer the SDK couldn't read. A 4xx
 * (a guard's refusal, a validation error) wrote nothing.
 */
export function mayHaveWritten(error: unknown): boolean {
  if (error instanceof CliError) return false;
  if (isRecord(error) && typeof error.statusCode === "number") return error.statusCode >= 500;
  return (
    error instanceof Error &&
    /ConnectionError|Timeout|Abort|UnexpectedClientError|ResponseValidationError/.test(error.name)
  );
}

/** Live was written, then test's write failed: the pair is half done. */
export class LinkPartialError extends CliError {
  constructor(
    readonly report: Omit<LinkReport, "test"> & { test: { id: string; result: "failed" } },
    readonly testError: unknown,
    testLabel: string,
  ) {
    super(
      `Live written: LIVE ${report.live?.id} has the key ${report.key}. ${testLabel} ${
        mayHaveWritten(testError) ? "may or may not have been written" : "was not written"
      }: ${describeCause(testError)}.`,
      4,
      "Run the same creem catalog link again to finish the pair: its live write is then unchanged. The next promote dry run proposes the live key for the test item too.",
    );
    this.name = "LinkPartialError";
  }
}

/**
 * A write got no clear answer ({@link mayHaveWritten}): it may have gone
 * through. `maybe` says what may have been written; nothing after it was sent.
 */
export class WriteUncertainError extends CliError {
  constructor(
    readonly maybe: string,
    readonly writeError: unknown,
    after: string,
    kind: LinkReport["kind"] = "product",
  ) {
    super(
      `${maybe}: its write got no clear answer (${describeCause(writeError)}).${after ? ` ${after}` : ""}`,
      describeError(writeError).exitCode,
      `Check the items in the dashboard (or with ${GET_COMMANDS[kind]}), then run the command again: a write that went through answers unchanged.`,
    );
    this.name = "WriteUncertainError";
  }
}

/** An API error as `code: message` from its body, else the error's message. */
export function describeCause(cause: unknown): string {
  if (typeof cause === "object" && cause !== null) {
    const body = (cause as { body?: unknown }).body;
    if (typeof body === "string") {
      try {
        const parsed = JSON.parse(body) as { code?: unknown; message?: unknown };
        if (typeof parsed.message === "string")
          return typeof parsed.code === "string"
            ? `${parsed.code}: ${parsed.message}`
            : parsed.message;
      } catch {
        // not JSON: fall through to the error's message
      }
    }
  }
  return cause instanceof Error ? cause.message : String(cause);
}

/** Creem answered a pairing write's dry run as a real write (Q59). */
function assertDryRun(side: Side, id: string, writeResult: { dryRun: boolean }): void {
  if (writeResult.dryRun !== true)
    throw new CliError(
      `Creem answered the dry run of ${side.toUpperCase()} ${id} with write_result.dry_run ${JSON.stringify(writeResult.dryRun)} instead of true, so it may have written the key. Nothing else was sent.`,
      1,
      "Check both items in the dashboard before running the command again.",
    );
}

/** An item as pairing reads it; a product group carries its members. */
export interface ReadItem {
  id: string;
  name: string;
  externalId: string | null;
  products?: { id: string; externalId: string | null }[];
}

export async function readItem(client: Creem, kind: PairKind, id: string): Promise<ReadItem> {
  switch (kind) {
    case "product":
      return (await client.products.get({ id })).result;
    case "meter":
      return (await client.meters.getMeter({ id })).result;
    case "product_group":
      return client.productGroups.get({ id });
  }
}

/**
 * The live groups among `candidates` that hold a product of the test group's
 * members, matched by the products' keys (ENG-3551): promote can't create the
 * test group while one does (`409` `product_already_grouped`).
 */
export async function liveGroupsHolding(
  live: Creem,
  members: readonly { externalId: string | null }[],
  candidates: readonly string[],
): Promise<string[]> {
  const keys = new Set(members.map((m) => m.externalId).filter((key) => key !== null));
  if (!keys.size) return [];
  const holders: string[] = [];
  for (const id of candidates) {
    const group = await live.productGroups.get({ id });
    if (group.products.some((p) => p.externalId !== null && keys.has(p.externalId)))
      holders.push(id);
  }
  return holders;
}

/** `PATCH` of one item's key, or its dry run. */
async function writeKey(
  client: Creem,
  kind: PairKind,
  id: string,
  externalId: string | null,
  dryRun: boolean,
): Promise<{ writeResult: { result: string; dryRun: boolean } }> {
  switch (kind) {
    case "product":
      return (
        await client.products.update({ id, dryRun, updateProductRequestEntity: { externalId } })
      ).result;
    case "meter":
      return (
        await client.meters.updateMeter({ id, dryRun, updateMeterApiRequestDto: { externalId } })
      ).result;
    case "product_group":
      // Only the key: a group's members and settings stay as they are.
      return client.productGroups.update({
        id,
        dryRun,
        updateProductGroupRequestEntity: { externalId },
      });
  }
}

/** The key `link` proposes for an item pair: the live item's key, else the test item's id. */
export const proposeItemKey = (live: { externalId: string | null } | null, testId: string) =>
  live?.externalId ?? testId;

/**
 * The two writes of a pair, in a fixed order (ADR § 2.10): first each side's
 * dry run, so a key either side already holds (`409` `external_id_taken`)
 * stops it before anything is written; then live, then test. A failed test
 * write is a {@link LinkPartialError}: the next `link`, or the next promote
 * dry run, finishes the pair.
 */
async function pairWrites(
  key: string,
  kind: LinkReport["kind"],
  live: {
    id: string;
    write: (dryRun: boolean) => Promise<{ writeResult: { result: string; dryRun: boolean } }>;
  } | null,
  test: {
    id: string;
    label: string;
    write: (dryRun: boolean) => Promise<{ writeResult: { result: string; dryRun: boolean } }>;
  },
): Promise<LinkReport> {
  if (live) assertDryRun("live", live.id, (await live.write(true)).writeResult);
  assertDryRun("test", test.id, (await test.write(true)).writeResult);
  let liveWrite: SideWrite | null = null;
  if (live)
    try {
      liveWrite = { id: live.id, result: (await live.write(false)).writeResult.result };
    } catch (cause) {
      if (!mayHaveWritten(cause)) throw cause;
      throw new WriteUncertainError(
        `LIVE ${live.id} may have the key ${key}`,
        cause,
        `${test.label} was not written.`,
        kind,
      );
    }
  try {
    const testWrite = { id: test.id, result: (await test.write(false)).writeResult.result };
    return { kind, key, live: liveWrite, test: testWrite };
  } catch (cause) {
    if (!liveWrite) {
      if (!mayHaveWritten(cause)) throw cause;
      throw new WriteUncertainError(`${test.label} may have the key ${key}`, cause, "", kind);
    }
    throw new LinkPartialError(
      { kind, key, live: liveWrite, test: { id: test.id, result: "failed" } },
      cause,
      test.label,
    );
  }
}

/** Writes `key` on the test item and, when given, on the live item (live first). */
export function linkItem(
  clients: Clients,
  input: { kind: PairKind; testId: string; liveId?: string | undefined; key: string },
): Promise<LinkReport> {
  const { kind, testId, liveId, key } = input;
  return pairWrites(
    key,
    kind,
    liveId === undefined
      ? null
      : { id: liveId, write: (dryRun) => writeKey(clients.live, kind, liveId, key, dryRun) },
    {
      id: testId,
      label: `TEST ${testId}`,
      write: (dryRun) => writeKey(clients.test, kind, testId, key, dryRun),
    },
  );
}

/** Clears the live item's key, which breaks its pair (renaming the key renames the identity, § 2.6). */
export async function unlinkItem(live: Creem, kind: PairKind, liveId: string): Promise<SideWrite> {
  const answer = await writeKey(live, kind, liveId, null, false);
  return { id: liveId, result: answer.writeResult.result };
}

type Feature = components.FeatureEntity;
type FeatureEntry = components.UpdateProductRequestEntityFeatures;

/** A stored feature as an edit entry of its product's write, with `externalId` set. */
function featureEntry(feature: Feature, externalId: string | null): FeatureEntry {
  const base = { id: feature.id, externalId, description: feature.description };
  switch (feature.type) {
    case "customerCredits":
      if (!feature.customerCredits) break;
      return { ...base, type: "customerCredits", customerCredits: feature.customerCredits };
    case "licenseKey":
      if (!feature.licenseKey) break;
      return { ...base, type: "licenseKey", licenseKey: feature.licenseKey };
    case "custom":
      return { ...base, type: "custom", privateNote: feature.privateNote ?? "" };
  }
  throw new CliError(
    `Feature ${feature.id} is a ${String(feature.type)} feature, which promote doesn't pair.`,
    2,
    "Link customer credit, license key or private note features.",
  );
}

/**
 * The product write that gives one feature its key: the product's complete set
 * of that feature's type, each feature as it is, with the key on this one,
 * because a feature left out of its type's set is removed (ADR § 2.9).
 */
function featureWrite(
  client: Creem,
  product: components.ProductEntity,
  featureId: string,
  key: string,
) {
  const target = (product.features ?? []).find((f) => f.id === featureId);
  if (!target)
    throw new CliError(
      `Product ${product.id} has no feature ${featureId}.`,
      2,
      "Check the feature id with creem products get.",
    );
  const features = (product.features ?? [])
    .filter((f) => f.type === target.type)
    .map((f) => featureEntry(f, f.id === featureId ? key : f.externalId));
  return {
    target,
    write: async (dryRun: boolean) =>
      (
        await client.products.update({
          id: product.id,
          dryRun,
          updateProductRequestEntity: { features },
        })
      ).result,
  };
}

/** The live product paired with a test product: the one with its key. */
export async function pairedLiveProduct(
  clients: Clients,
  testProduct: components.ProductEntity,
): Promise<components.ProductEntity> {
  const key = testProduct.externalId;
  if (!key)
    throw new CliError(
      `Test product ${testProduct.id} has no key, so it has no live pair yet.`,
      2,
      "Pair the products first (link the product first: creem catalog link --kind product), then link its features.",
    );
  const page = await clients.live.products.search({ externalId: key });
  const live = page.result.items.find((p) => p.externalId === key);
  if (!live)
    throw new CliError(
      `No live product has the key ${key}.`,
      2,
      "Promote the product first, or link it to its live product with creem catalog link --kind product.",
    );
  return live;
}

/**
 * The key `link --kind feature` proposes: the test feature's own key (a key
 * renamed in test goes onto the live feature, never the old live key back onto
 * test), else the live feature's, else the test feature's id.
 */
export const proposeFeatureKey = (test: Feature, live: Feature | undefined) =>
  test.externalId ?? live?.externalId ?? test.id;

export type FeatureLink = {
  testProduct: components.ProductEntity;
  testFeature: Feature;
} & (
  | { liveProduct: components.ProductEntity; liveFeature: Feature }
  /** A test-only key: no live feature, so no live product is read or needed. */
  | { liveProduct?: undefined; liveFeature?: undefined }
);

/**
 * Reads the test product and feature of a feature link and, when it links to a
 * live feature, the paired live product and that feature.
 */
export async function readFeatureLink(
  clients: Clients,
  input: { testProductId: string; testFeatureId: string; liveFeatureId?: string | undefined },
): Promise<FeatureLink> {
  const testProduct = (await clients.test.products.get({ id: input.testProductId })).result;
  const testFeature = (testProduct.features ?? []).find((f) => f.id === input.testFeatureId);
  if (!testFeature)
    throw new CliError(
      `Test product ${testProduct.id} has no feature ${input.testFeatureId}.`,
      2,
      "Check the feature id with creem products get.",
    );
  if (input.liveFeatureId === undefined) return { testProduct, testFeature };
  const liveProduct = await pairedLiveProduct(clients, testProduct);
  const liveFeature = (liveProduct.features ?? []).find((f) => f.id === input.liveFeatureId);
  if (!liveFeature)
    throw new CliError(
      `Live product ${liveProduct.id} has no feature ${input.liveFeatureId}.`,
      2,
      "Check the feature id with creem products get --environment live.",
    );
  if (liveFeature.type !== testFeature.type)
    throw new CliError(
      `Feature ${testFeature.id} is ${testFeature.type}, ${liveFeature.id} is ${liveFeature.type}.`,
      2,
      "Pair features of the same type.",
    );
  return { testProduct, liveProduct, testFeature, liveFeature };
}

/**
 * Gives a test feature and its live feature the same key through each side's
 * product write, live first. With no live feature it is one write, on test.
 */
export function linkFeature(clients: Clients, link: FeatureLink, key: string): Promise<LinkReport> {
  const test = featureWrite(clients.test, link.testProduct, link.testFeature.id, key);
  const live = link.liveFeature
    ? {
        id: link.liveFeature.id,
        write: featureWrite(clients.live, link.liveProduct, link.liveFeature.id, key).write,
      }
    : null;
  return pairWrites(key, "feature", live, {
    id: link.testFeature.id,
    label: `TEST ${link.testFeature.id} (product ${link.testProduct.id})`,
    write: test.write,
  });
}

/**
 * Q102: copies the confirmed live-only `metadata` keys (the conflict's
 * `details.keys` the merchant said yes to) into the test product, promote
 * having no write path into test. A key live gained since, or one test has
 * by now, is left alone. Answers the keys it copied.
 */
export async function copyLiveMetadata(
  clients: Clients,
  testId: string,
  liveId: string,
  keys: readonly string[],
): Promise<string[]> {
  const [{ result: test }, { result: live }] = await Promise.all([
    clients.test.products.get({ id: testId }),
    clients.live.products.get({ id: liveId }),
  ]);
  const testMetadata: Record<string, unknown> = { ...(test.metadata ?? {}) };
  const liveMetadata: Record<string, unknown> = live.metadata ?? {};
  const copied = keys.filter(
    (key) => Object.hasOwn(liveMetadata, key) && !Object.hasOwn(testMetadata, key),
  );
  if (!copied.length) return [];
  for (const key of copied) testMetadata[key] = liveMetadata[key];
  const write = async (dryRun: boolean) =>
    (
      await clients.test.products.update({
        id: testId,
        dryRun,
        updateProductRequestEntity: { metadata: testMetadata },
      })
    ).result;
  assertDryRun("test", testId, (await write(true)).writeResult);
  try {
    await write(false);
  } catch (cause) {
    if (!mayHaveWritten(cause)) throw cause;
    throw new WriteUncertainError(
      `TEST ${testId} may have the metadata ${copied.join(", ")}`,
      cause,
      "",
    );
  }
  return copied;
}
