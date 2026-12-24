# @creem_io/ingestion

## 0.2.3

### Patch Changes

- 37aad0f: Bump creem SDK dependency to 2.7.0

## 0.2.2

### Patch Changes

- 5f70256: Bump creem SDK dependency to 2.6.0

## 0.2.1

### Patch Changes

- 9c4e2f0: Bump creem SDK dependency to 2.5.0

## 0.2.0

### Minor Changes

- 2020a54: Ingestion moves to `creem` 2, so this release breaks code that names the SDK client through ingestion's types. `IngestionConfig` defaults to `IngestionConfig<Creem>` of `creem` 2, and `config.client` now has the 2.0 method shapes.
  - An app that keeps `creem` 1.x and annotates `const config: IngestionConfig = { client }` no longer compiles: the 1.x client is a different class. Annotate with the client's own type, `IngestionConfig<typeof client>`, or leave the annotation off and let `Ingestion()` infer it.
  - Code that calls SDK methods through `config.client` uses the 2.0 calls, which take one request object: `config.client?.customers.retrieve({ customerId: "cust_1" })` instead of `retrieve("cust_1")`. See the `creem` 2.0 migration guide.

  `Ingestion({ client })` itself accepts a client from either major: it needs only `events.ingestEvents` (the new `IngestionClient` type), and `IngestionConfig<Client extends IngestionClient = Creem>` takes the client's type as an optional parameter.

### Patch Changes

- Updated dependencies [2020a54]
- Updated dependencies [2020a54]
  - creem@2.0.0

## 0.1.4

### Patch Changes

- 8626f81: Bump creem SDK dependency to 1.13.0
- Updated dependencies [d7a4947]
  - creem@1.14.0

## 0.1.3

### Patch Changes

- 2b9f0a1: Harden the delivery guarantees and the package's `creem` dependency.
  - A throwing `onError`/`onWarnings` hook no longer rejects `flush()`, poisons
    every later flush, or surfaces as an unhandled rejection; hook failures are
    swallowed and delivery continues.
  - The direct `ingest()` path now assigns an `eventId` to events that lack
    one, so retrying the call (yours, or the SDK's configured backoff) replays
    the same ids and cannot bill twice.
  - A `.cost()` or properties resolver that throws is reported via `onError`
    as the new `resolver_failed` code instead of throwing into the metered call.
  - `creem` is depended on as a caret range (`^1.12.0`) rather than an exact
    pin, so a consumer's own SDK copy satisfies it and `IngestionConfig.client`
    typechecks against it; the SDK release cascade now keeps the range current.
  - `engines.node` is `>=22`, matching the optional `@ai-sdk/provider` peer.
  - `maxRetries` is documented as retries after the first attempt (default 5,
    up to 6 deliveries), which is what the pipeline always did.

## 0.1.2

### Patch Changes

- Updated dependencies [690edab]
  - creem@1.13.0

## 0.1.1

### Patch Changes

- Updated dependencies [b9d214c]
  - creem@1.12.0

## 0.1.0

### Minor Changes

- 434d6f4: Initial release of the Creem usage-ingestion toolkit.
  - `Ingestion({ apiKey })` pipeline with two paths: direct awaited
    `ingest(events)` and buffered `enqueue(event)` / `flush()` that never
    throws into or slows the caller's request path.
  - Buffered delivery: batching (size + interval), bounded queue, retry with
    backoff that replays the same `event_id`s (server dedup makes retries
    billing-safe), poison-pill eviction (a 422-rejected event is evicted and
    the rest of its batch delivered), `onError` / `onWarnings` hooks, and an
    `unref`'d flush timer for clean process exit.
  - Strategy layer: `strategy(s).cost(fn).ingest(name)` chain with the
    `IngestionStrategy` base class — stateless per customer, reserved
    `strategy` and `_cost` property keys written by the pipeline.
  - `AiSdkStrategy` (`@creem_io/ingestion/ai-sdk` subpath): wrap a Vercel AI
    SDK language model (`LanguageModelV3`/`V4`, AI SDK 6+) and every
    generate/stream call emits token counts, model, and vendor; stream usage
    is read from the `finish` part in passing, never buffered.
  - `DeltaTimeStrategy`: time an execution and bill the duration
    (`delta_time_ms`); failed executions bill nothing.
