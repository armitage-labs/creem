# Creem

Developer-friendly & type-safe Typescript SDK specifically catered to leverage _creem_ API.

<div align="left">
    <a href="https://www.speakeasy.com/?utm_source=creem&utm_campaign=typescript"><img src="https://custom-icon-badges.demolab.com/badge/-Built%20By%20Speakeasy-212015?style=for-the-badge&logoColor=FBE331&logo=speakeasy&labelColor=545454" /></a>
    <a href="https://opensource.org/licenses/MIT">
        <img src="https://img.shields.io/badge/License-MIT-blue.svg" style="width: 100px; height: 28px;" />
    </a>
</div>

<br /><br />
<!-- Start Summary [summary] -->
## Summary

Creem API: Creem is an all-in-one platform for managing subscriptions and recurring revenue, tailored specifically for today's SaaS companies. It enables you to boost revenue, enhance customer retention, and scale your operations seamlessly.

For more information about the API: [Creem Documentation](https://docs.creem.io)
<!-- End Summary [summary] -->

<!-- Start Table of Contents [toc] -->
## Table of Contents
<!-- $toc-max-depth=2 -->
* [Creem](#creem)
  * [SDK Installation](#sdk-installation)
  * [Requirements](#requirements)
  * [SDK Example Usage](#sdk-example-usage)
  * [Authentication](#authentication)
  * [Available Resources and Operations](#available-resources-and-operations)
  * [Standalone functions](#standalone-functions)
  * [Pagination](#pagination)
  * [Retries](#retries)
  * [Error Handling](#error-handling)
  * [Server Selection](#server-selection)
  * [Custom HTTP Client](#custom-http-client)
  * [Debugging](#debugging)
* [For coding agents](#for-coding-agents)
* [Development](#development)
  * [Maturity](#maturity)
  * [Contributions](#contributions)

<!-- End Table of Contents [toc] -->

<!-- Start SDK Installation [installation] -->
## SDK Installation

The SDK can be installed with either [npm](https://www.npmjs.com/), [pnpm](https://pnpm.io/), [bun](https://bun.sh/) or [yarn](https://classic.yarnpkg.com/en/) package managers.

### NPM

```bash
npm add creem
```

### PNPM

```bash
pnpm add creem
```

### Bun

```bash
bun add creem
```

### Yarn

```bash
yarn add creem
```

> [!NOTE]
> This package is published with CommonJS and ES Modules (ESM) support.


### Model Context Protocol (MCP) Server

This SDK is also an installable MCP server where the various SDK methods are
exposed as tools that can be invoked by AI applications.

> Node.js v20 or greater is required to run the MCP server from npm.

<details>
<summary>Claude installation steps</summary>

Add the following server definition to your `claude_desktop_config.json` file:

```json
{
  "mcpServers": {
    "Creem": {
      "command": "npx",
      "args": [
        "-y", "--package", "creem",
        "--",
        "mcp", "start",
        "--api-key", "..."
      ]
    }
  }
}
```

</details>

<details>
<summary>Cursor installation steps</summary>

Create a `.cursor/mcp.json` file in your project root with the following content:

```json
{
  "mcpServers": {
    "Creem": {
      "command": "npx",
      "args": [
        "-y", "--package", "creem",
        "--",
        "mcp", "start",
        "--api-key", "..."
      ]
    }
  }
}
```

</details>

You can also run MCP servers as a standalone binary with no additional dependencies. You must pull these binaries from available Github releases:

```bash
curl -L -o mcp-server \
    https://github.com/{org}/{repo}/releases/download/{tag}/mcp-server-bun-darwin-arm64 && \
chmod +x mcp-server
```

If the repo is a private repo you must add your Github PAT to download a release `-H "Authorization: Bearer {GITHUB_PAT}"`.


```json
{
  "mcpServers": {
    "Todos": {
      "command": "./DOWNLOAD/PATH/mcp-server",
      "args": [
        "start"
      ]
    }
  }
}
```

For a full list of server arguments, run:

```sh
npx -y --package creem -- mcp start --help
```
<!-- End SDK Installation [installation] -->

<!-- Start Requirements [requirements] -->
## Requirements

For supported JavaScript runtimes, please consult [RUNTIMES.md](RUNTIMES.md).
<!-- End Requirements [requirements] -->

<!-- Start SDK Example Usage [usage] -->
## SDK Example Usage

### Example

```typescript
import { Creem } from "creem";

const creem = new Creem({
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```
<!-- End SDK Example Usage [usage] -->

<!-- Start Authentication [security] -->
## Authentication

### Per-Client Security Schemes

This SDK supports the following security scheme globally:

| Name     | Type   | Scheme  | Environment Variable |
| -------- | ------ | ------- | -------------------- |
| `apiKey` | apiKey | API key | `CREEM_API_KEY`      |

To authenticate with the API the `apiKey` parameter must be set when initializing the SDK client instance. For example:
```typescript
import { Creem } from "creem";

const creem = new Creem({
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```
<!-- End Authentication [security] -->

<!-- Start Available Resources and Operations [operations] -->
## Available Resources and Operations

<details open>
<summary>Available methods</summary>

### [Affiliates](docs/sdks/affiliates/README.md)

* [createInvite](docs/sdks/affiliates/README.md#createinvite) - Create an affiliate invitation
* [listInvites](docs/sdks/affiliates/README.md#listinvites) - List affiliate invitations
* [list](docs/sdks/affiliates/README.md#list) - List all affiliates
* [retrieve](docs/sdks/affiliates/README.md#retrieve) - Retrieve an affiliate
* [listCommissions](docs/sdks/affiliates/README.md#listcommissions) - List affiliate commissions

### [Catalog](docs/sdks/catalog/README.md)

* [getRevision](docs/sdks/catalog/README.md#getrevision) - Get the revision of the store's catalog
* [validate](docs/sdks/catalog/README.md#validate) - Validate a batch of catalog writes together, without writing anything.
* [promote](docs/sdks/catalog/README.md#promote) - Promote the test catalog to live (meters, products, product groups and discounts).

### [Checkouts](docs/sdks/checkouts/README.md)

* [retrieve](docs/sdks/checkouts/README.md#retrieve) - Retrieve a checkout session.
* [create](docs/sdks/checkouts/README.md#create) - Creates a new checkout session.

### [ClientLicenses](docs/sdks/clientlicenses/README.md)

* [activate](docs/sdks/clientlicenses/README.md#activate) - Activate a license key with the key alone.
* [deactivate](docs/sdks/clientlicenses/README.md#deactivate) - Deactivate a license key instance with the key alone.
* [validate](docs/sdks/clientlicenses/README.md#validate) - Validate a license key or instance with the key alone.

### [CustomerCredits](docs/sdks/customercredits/README.md)

* [createAccount](docs/sdks/customercredits/README.md#createaccount) - Create a customer credits account
* [listAccounts](docs/sdks/customercredits/README.md#listaccounts) - List customer credits accounts
* [getAccount](docs/sdks/customercredits/README.md#getaccount) - Retrieve a customer credits account
* [getAccountBalance](docs/sdks/customercredits/README.md#getaccountbalance) - Get account balance
* [listEntries](docs/sdks/customercredits/README.md#listentries) - List account entries
* [freezeAccount](docs/sdks/customercredits/README.md#freezeaccount) - Freeze an account
* [unfreezeAccount](docs/sdks/customercredits/README.md#unfreezeaccount) - Unfreeze an account
* [creditAccount](docs/sdks/customercredits/README.md#creditaccount) - Credit an account
* [debitAccount](docs/sdks/customercredits/README.md#debitaccount) - Debit an account
* [reverseTransaction](docs/sdks/customercredits/README.md#reversetransaction) - Reverse a transaction
* [closeAccount](docs/sdks/customercredits/README.md#closeaccount) - Close an account
* [postTransaction](docs/sdks/customercredits/README.md#posttransaction) - Post a transaction
* [listTransactionsByReference](docs/sdks/customercredits/README.md#listtransactionsbyreference) - List transactions by reference
* [getTransaction](docs/sdks/customercredits/README.md#gettransaction) - Retrieve a transaction
* [reverseTransactionById](docs/sdks/customercredits/README.md#reversetransactionbyid) - Reverse a transaction

### [Customers](docs/sdks/customers/README.md)

* [list](docs/sdks/customers/README.md#list) - List all customers
* [getOrders](docs/sdks/customers/README.md#getorders) - List customer orders
* [listSubscriptions](docs/sdks/customers/README.md#listsubscriptions) - List customer subscriptions
* [listLicenses](docs/sdks/customers/README.md#listlicenses) - List customer licenses
* [retrieve](docs/sdks/customers/README.md#retrieve) - Retrieve a customer
* [create](docs/sdks/customers/README.md#create) - Create a customer
* [update](docs/sdks/customers/README.md#update) - Update a customer
* [generateBillingLinks](docs/sdks/customers/README.md#generatebillinglinks) - Generate Customer Links

### [Discounts](docs/sdks/discounts/README.md)

* [search](docs/sdks/discounts/README.md#search) - Search discounts
* [get](docs/sdks/discounts/README.md#get) - Retrieve discount
* [create](docs/sdks/discounts/README.md#create) - Creates a discount, or updates the one with the same external_id.
* [update](docs/sdks/discounts/README.md#update) - Update a discount.
* [delete](docs/sdks/discounts/README.md#delete) - Delete a discount.

### [Events](docs/sdks/events/README.md)

* [ingestEvents](docs/sdks/events/README.md#ingestevents) - Ingest usage events
* [previewEvents](docs/sdks/events/README.md#previewevents) - Preview usage events
* [listEvents](docs/sdks/events/README.md#listevents) - List usage events

### [Files](docs/sdks/files/README.md)

* [createUpload](docs/sdks/files/README.md#createupload) - Upload a file
* [confirmUpload](docs/sdks/files/README.md#confirmupload) - Confirm an uploaded file

### [Licenses](docs/sdks/licenses/README.md)

* [activate](docs/sdks/licenses/README.md#activate) - Activates a license key.
* [deactivate](docs/sdks/licenses/README.md#deactivate) - Deactivate a license key instance.
* [validate](docs/sdks/licenses/README.md#validate) - Validates a license key or instance.
* [listInstances](docs/sdks/licenses/README.md#listinstances) - List license instances.

### [Meters](docs/sdks/meters/README.md)

* [createMeter](docs/sdks/meters/README.md#createmeter) - Create a meter
* [listMeters](docs/sdks/meters/README.md#listmeters) - List meters
* [previewMeter](docs/sdks/meters/README.md#previewmeter) - Preview an unsaved meter definition
* [getMeter](docs/sdks/meters/README.md#getmeter) - Retrieve a meter
* [updateMeter](docs/sdks/meters/README.md#updatemeter) - Update a meter
* [previewExistingMeter](docs/sdks/meters/README.md#previewexistingmeter) - Preview an existing meter
* [getConsumedUnits](docs/sdks/meters/README.md#getconsumedunits) - Get consumed units for a customer
* [archiveMeter](docs/sdks/meters/README.md#archivemeter) - Archive a meter
* [unarchiveMeter](docs/sdks/meters/README.md#unarchivemeter) - Unarchive a meter

### [Moderation](docs/sdks/moderation/README.md)

* [screenPrompt](docs/sdks/moderation/README.md#screenprompt) - Screen a prompt

### [ProductGroups](docs/sdks/productgroups/README.md)

* [create](docs/sdks/productgroups/README.md#create) - Create a product group
* [list](docs/sdks/productgroups/README.md#list) - List product groups
* [get](docs/sdks/productgroups/README.md#get) - Retrieve a product group
* [update](docs/sdks/productgroups/README.md#update) - Update a product group
* [delete](docs/sdks/productgroups/README.md#delete) - Delete a product group
* [addProduct](docs/sdks/productgroups/README.md#addproduct) - Add a product to a product group
* [removeProduct](docs/sdks/productgroups/README.md#removeproduct) - Remove a product from a product group

### [Products](docs/sdks/products/README.md)

* [search](docs/sdks/products/README.md#search) - List all products
* [create](docs/sdks/products/README.md#create) - Creates a product, or updates the one with the same external_id.
* [get](docs/sdks/products/README.md#get) - Get a product by ID
* [update](docs/sdks/products/README.md#update) - Update a product
* [archive](docs/sdks/products/README.md#archive) - Archive a product
* [listPrices](docs/sdks/products/README.md#listprices) - List the price versions of a product

### [Splits](docs/sdks/splits/README.md)

* [create](docs/sdks/splits/README.md#create) - Create a split
* [list](docs/sdks/splits/README.md#list) - List all splits
* [retrieve](docs/sdks/splits/README.md#retrieve) - Retrieve a split
* [delete](docs/sdks/splits/README.md#delete) - Delete a split

### [Stats](docs/sdks/stats/README.md)

* [getSummary](docs/sdks/stats/README.md#getsummary) - Get store metrics summary

### [Subscriptions](docs/sdks/subscriptions/README.md)

* [get](docs/sdks/subscriptions/README.md#get) - Retrieve a subscription
* [search](docs/sdks/subscriptions/README.md#search) - List all subscriptions
* [cancel](docs/sdks/subscriptions/README.md#cancel) - Cancel a subscription.
* [update](docs/sdks/subscriptions/README.md#update) - Update a subscription.
* [upgrade](docs/sdks/subscriptions/README.md#upgrade) - Upgrade a subscription to a different product
* [endTrial](docs/sdks/subscriptions/README.md#endtrial) - End a trial now
* [pause](docs/sdks/subscriptions/README.md#pause) - Pause a subscription.
* [resume](docs/sdks/subscriptions/README.md#resume) - Resume a subscription.

### [Transactions](docs/sdks/transactions/README.md)

* [getById](docs/sdks/transactions/README.md#getbyid) - Get a transaction by ID
* [search](docs/sdks/transactions/README.md#search) - List all transactions
* [refund](docs/sdks/transactions/README.md#refund) - Refund a payment

### [Webhooks](docs/sdks/webhooks/README.md)

* [list](docs/sdks/webhooks/README.md#list) - List webhook endpoints
* [create](docs/sdks/webhooks/README.md#create) - Create a webhook endpoint
* [get](docs/sdks/webhooks/README.md#get) - Retrieve a webhook endpoint
* [update](docs/sdks/webhooks/README.md#update) - Update a webhook endpoint
* [delete](docs/sdks/webhooks/README.md#delete) - Delete a webhook endpoint
* [getSecret](docs/sdks/webhooks/README.md#getsecret) - Retrieve a webhook signing secret
* [listPendingEvents](docs/sdks/webhooks/README.md#listpendingevents) - List pending events for a CLI webhook endpoint
* [acknowledgeEvent](docs/sdks/webhooks/README.md#acknowledgeevent) - Acknowledge a CLI webhook event

</details>
<!-- End Available Resources and Operations [operations] -->

<!-- Start Standalone functions [standalone-funcs] -->
## Standalone functions

All the methods listed above are available as standalone functions. These
functions are ideal for use in applications running in the browser, serverless
runtimes or other environments where application bundle size is a primary
concern. When using a bundler to build your application, all unused
functionality will be either excluded from the final bundle or tree-shaken away.

To read more about standalone functions, check [FUNCTIONS.md](./FUNCTIONS.md).

<details>

<summary>Available standalone functions</summary>

- [`affiliatesCreateInvite`](docs/sdks/affiliates/README.md#createinvite) - Create an affiliate invitation
- [`affiliatesList`](docs/sdks/affiliates/README.md#list) - List all affiliates
- [`affiliatesListCommissions`](docs/sdks/affiliates/README.md#listcommissions) - List affiliate commissions
- [`affiliatesListInvites`](docs/sdks/affiliates/README.md#listinvites) - List affiliate invitations
- [`affiliatesRetrieve`](docs/sdks/affiliates/README.md#retrieve) - Retrieve an affiliate
- [`catalogGetRevision`](docs/sdks/catalog/README.md#getrevision) - Get the revision of the store's catalog
- [`catalogPromote`](docs/sdks/catalog/README.md#promote) - Promote the test catalog to live (meters, products, product groups and discounts).
- [`catalogValidate`](docs/sdks/catalog/README.md#validate) - Validate a batch of catalog writes together, without writing anything.
- [`checkoutsCreate`](docs/sdks/checkouts/README.md#create) - Creates a new checkout session.
- [`checkoutsRetrieve`](docs/sdks/checkouts/README.md#retrieve) - Retrieve a checkout session.
- [`clientLicensesActivate`](docs/sdks/clientlicenses/README.md#activate) - Activate a license key with the key alone.
- [`clientLicensesDeactivate`](docs/sdks/clientlicenses/README.md#deactivate) - Deactivate a license key instance with the key alone.
- [`clientLicensesValidate`](docs/sdks/clientlicenses/README.md#validate) - Validate a license key or instance with the key alone.
- [`customerCreditsCloseAccount`](docs/sdks/customercredits/README.md#closeaccount) - Close an account
- [`customerCreditsCreateAccount`](docs/sdks/customercredits/README.md#createaccount) - Create a customer credits account
- [`customerCreditsCreditAccount`](docs/sdks/customercredits/README.md#creditaccount) - Credit an account
- [`customerCreditsDebitAccount`](docs/sdks/customercredits/README.md#debitaccount) - Debit an account
- [`customerCreditsFreezeAccount`](docs/sdks/customercredits/README.md#freezeaccount) - Freeze an account
- [`customerCreditsGetAccount`](docs/sdks/customercredits/README.md#getaccount) - Retrieve a customer credits account
- [`customerCreditsGetAccountBalance`](docs/sdks/customercredits/README.md#getaccountbalance) - Get account balance
- [`customerCreditsGetTransaction`](docs/sdks/customercredits/README.md#gettransaction) - Retrieve a transaction
- [`customerCreditsListAccounts`](docs/sdks/customercredits/README.md#listaccounts) - List customer credits accounts
- [`customerCreditsListEntries`](docs/sdks/customercredits/README.md#listentries) - List account entries
- [`customerCreditsListTransactionsByReference`](docs/sdks/customercredits/README.md#listtransactionsbyreference) - List transactions by reference
- [`customerCreditsPostTransaction`](docs/sdks/customercredits/README.md#posttransaction) - Post a transaction
- [`customerCreditsReverseTransaction`](docs/sdks/customercredits/README.md#reversetransaction) - Reverse a transaction
- [`customerCreditsReverseTransactionById`](docs/sdks/customercredits/README.md#reversetransactionbyid) - Reverse a transaction
- [`customerCreditsUnfreezeAccount`](docs/sdks/customercredits/README.md#unfreezeaccount) - Unfreeze an account
- [`customersCreate`](docs/sdks/customers/README.md#create) - Create a customer
- [`customersGenerateBillingLinks`](docs/sdks/customers/README.md#generatebillinglinks) - Generate Customer Links
- [`customersGetOrders`](docs/sdks/customers/README.md#getorders) - List customer orders
- [`customersList`](docs/sdks/customers/README.md#list) - List all customers
- [`customersListLicenses`](docs/sdks/customers/README.md#listlicenses) - List customer licenses
- [`customersListSubscriptions`](docs/sdks/customers/README.md#listsubscriptions) - List customer subscriptions
- [`customersRetrieve`](docs/sdks/customers/README.md#retrieve) - Retrieve a customer
- [`customersUpdate`](docs/sdks/customers/README.md#update) - Update a customer
- [`discountsCreate`](docs/sdks/discounts/README.md#create) - Creates a discount, or updates the one with the same external_id.
- [`discountsDelete`](docs/sdks/discounts/README.md#delete) - Delete a discount.
- [`discountsGet`](docs/sdks/discounts/README.md#get) - Retrieve discount
- [`discountsSearch`](docs/sdks/discounts/README.md#search) - Search discounts
- [`discountsUpdate`](docs/sdks/discounts/README.md#update) - Update a discount.
- [`eventsIngestEvents`](docs/sdks/events/README.md#ingestevents) - Ingest usage events
- [`eventsListEvents`](docs/sdks/events/README.md#listevents) - List usage events
- [`eventsPreviewEvents`](docs/sdks/events/README.md#previewevents) - Preview usage events
- [`filesConfirmUpload`](docs/sdks/files/README.md#confirmupload) - Confirm an uploaded file
- [`filesCreateUpload`](docs/sdks/files/README.md#createupload) - Upload a file
- [`licensesActivate`](docs/sdks/licenses/README.md#activate) - Activates a license key.
- [`licensesDeactivate`](docs/sdks/licenses/README.md#deactivate) - Deactivate a license key instance.
- [`licensesListInstances`](docs/sdks/licenses/README.md#listinstances) - List license instances.
- [`licensesValidate`](docs/sdks/licenses/README.md#validate) - Validates a license key or instance.
- [`metersArchiveMeter`](docs/sdks/meters/README.md#archivemeter) - Archive a meter
- [`metersCreateMeter`](docs/sdks/meters/README.md#createmeter) - Create a meter
- [`metersGetConsumedUnits`](docs/sdks/meters/README.md#getconsumedunits) - Get consumed units for a customer
- [`metersGetMeter`](docs/sdks/meters/README.md#getmeter) - Retrieve a meter
- [`metersListMeters`](docs/sdks/meters/README.md#listmeters) - List meters
- [`metersPreviewExistingMeter`](docs/sdks/meters/README.md#previewexistingmeter) - Preview an existing meter
- [`metersPreviewMeter`](docs/sdks/meters/README.md#previewmeter) - Preview an unsaved meter definition
- [`metersUnarchiveMeter`](docs/sdks/meters/README.md#unarchivemeter) - Unarchive a meter
- [`metersUpdateMeter`](docs/sdks/meters/README.md#updatemeter) - Update a meter
- [`moderationScreenPrompt`](docs/sdks/moderation/README.md#screenprompt) - Screen a prompt
- [`productGroupsAddProduct`](docs/sdks/productgroups/README.md#addproduct) - Add a product to a product group
- [`productGroupsCreate`](docs/sdks/productgroups/README.md#create) - Create a product group
- [`productGroupsDelete`](docs/sdks/productgroups/README.md#delete) - Delete a product group
- [`productGroupsGet`](docs/sdks/productgroups/README.md#get) - Retrieve a product group
- [`productGroupsList`](docs/sdks/productgroups/README.md#list) - List product groups
- [`productGroupsRemoveProduct`](docs/sdks/productgroups/README.md#removeproduct) - Remove a product from a product group
- [`productGroupsUpdate`](docs/sdks/productgroups/README.md#update) - Update a product group
- [`productsArchive`](docs/sdks/products/README.md#archive) - Archive a product
- [`productsCreate`](docs/sdks/products/README.md#create) - Creates a product, or updates the one with the same external_id.
- [`productsGet`](docs/sdks/products/README.md#get) - Get a product by ID
- [`productsListPrices`](docs/sdks/products/README.md#listprices) - List the price versions of a product
- [`productsSearch`](docs/sdks/products/README.md#search) - List all products
- [`productsUpdate`](docs/sdks/products/README.md#update) - Update a product
- [`splitsCreate`](docs/sdks/splits/README.md#create) - Create a split
- [`splitsDelete`](docs/sdks/splits/README.md#delete) - Delete a split
- [`splitsList`](docs/sdks/splits/README.md#list) - List all splits
- [`splitsRetrieve`](docs/sdks/splits/README.md#retrieve) - Retrieve a split
- [`statsGetSummary`](docs/sdks/stats/README.md#getsummary) - Get store metrics summary
- [`subscriptionsCancel`](docs/sdks/subscriptions/README.md#cancel) - Cancel a subscription.
- [`subscriptionsEndTrial`](docs/sdks/subscriptions/README.md#endtrial) - End a trial now
- [`subscriptionsGet`](docs/sdks/subscriptions/README.md#get) - Retrieve a subscription
- [`subscriptionsPause`](docs/sdks/subscriptions/README.md#pause) - Pause a subscription.
- [`subscriptionsResume`](docs/sdks/subscriptions/README.md#resume) - Resume a subscription.
- [`subscriptionsSearch`](docs/sdks/subscriptions/README.md#search) - List all subscriptions
- [`subscriptionsUpdate`](docs/sdks/subscriptions/README.md#update) - Update a subscription.
- [`subscriptionsUpgrade`](docs/sdks/subscriptions/README.md#upgrade) - Upgrade a subscription to a different product
- [`transactionsGetById`](docs/sdks/transactions/README.md#getbyid) - Get a transaction by ID
- [`transactionsRefund`](docs/sdks/transactions/README.md#refund) - Refund a payment
- [`transactionsSearch`](docs/sdks/transactions/README.md#search) - List all transactions
- [`webhooksAcknowledgeEvent`](docs/sdks/webhooks/README.md#acknowledgeevent) - Acknowledge a CLI webhook event
- [`webhooksCreate`](docs/sdks/webhooks/README.md#create) - Create a webhook endpoint
- [`webhooksDelete`](docs/sdks/webhooks/README.md#delete) - Delete a webhook endpoint
- [`webhooksGet`](docs/sdks/webhooks/README.md#get) - Retrieve a webhook endpoint
- [`webhooksGetSecret`](docs/sdks/webhooks/README.md#getsecret) - Retrieve a webhook signing secret
- [`webhooksList`](docs/sdks/webhooks/README.md#list) - List webhook endpoints
- [`webhooksListPendingEvents`](docs/sdks/webhooks/README.md#listpendingevents) - List pending events for a CLI webhook endpoint
- [`webhooksUpdate`](docs/sdks/webhooks/README.md#update) - Update a webhook endpoint

</details>
<!-- End Standalone functions [standalone-funcs] -->

<!-- Start Pagination [pagination] -->
## Pagination

Some of the endpoints in this SDK support pagination. To use pagination, you
make your SDK calls as usual, but the returned response object will also be an
async iterable that can be consumed using the [`for await...of`][for-await-of]
syntax.

[for-await-of]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/for-await...of

Here's an example of one such pagination call:

```typescript
import { Creem } from "creem";

const creem = new Creem({
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```
<!-- End Pagination [pagination] -->

<!-- Start Retries [retries] -->
## Retries

Some of the endpoints in this SDK support retries.  If you use the SDK without any configuration, it will fall back to the default retry strategy provided by the API.  However, the default retry strategy can be overridden on a per-operation basis, or across the entire SDK.

To change the default retry strategy for a single API call, simply provide a retryConfig object to the call:
```typescript
import { Creem } from "creem";

const creem = new Creem({
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  }, {
    retries: {
      strategy: "backoff",
      backoff: {
        initialInterval: 1,
        maxInterval: 50,
        exponent: 1.1,
        maxElapsedTime: 100,
      },
      retryConnectionErrors: false,
    },
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```

If you'd like to override the default retry strategy for all operations that support retries, you can provide a retryConfig at SDK initialization:
```typescript
import { Creem } from "creem";

const creem = new Creem({
  retryConfig: {
    strategy: "backoff",
    backoff: {
      initialInterval: 1,
      maxInterval: 50,
      exponent: 1.1,
      maxElapsedTime: 100,
    },
    retryConnectionErrors: false,
  },
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```
<!-- End Retries [retries] -->

<!-- Start Error Handling [errors] -->
## Error Handling

[`CreemError`](./src/models/errors/creemerror.ts) is the base class for all HTTP error responses. It has the following properties:

| Property            | Type       | Description                                                                             |
| ------------------- | ---------- | --------------------------------------------------------------------------------------- |
| `error.message`     | `string`   | Error message                                                                           |
| `error.statusCode`  | `number`   | HTTP response status code eg `404`                                                      |
| `error.headers`     | `Headers`  | HTTP response headers                                                                   |
| `error.body`        | `string`   | HTTP body. Can be empty string if no body is returned.                                  |
| `error.rawResponse` | `Response` | Raw HTTP response                                                                       |
| `error.data$`       |            | Optional. Some errors may contain structured data. [See Error Classes](#error-classes). |

### Example
```typescript
import { Creem } from "creem";
import * as errors from "creem/models/errors";

const creem = new Creem();

async function run() {
  try {
    const result = await creem.clientLicenses.activate({
      key: "<key>",
      instanceName: "<value>",
    });

    console.log(result);
  } catch (error) {
    // The base class for HTTP error responses
    if (error instanceof errors.CreemError) {
      console.log(error.message);
      console.log(error.statusCode);
      console.log(error.body);
      console.log(error.headers);

      // Depending on the method different errors may be thrown
      if (error instanceof errors.TooManyRequestsErrorEntity) {
        console.log(error.data$.traceId); // string
        console.log(error.data$.status); // number
        console.log(error.data$.error); // string
        console.log(error.data$.message); // string[]
        console.log(error.data$.timestamp); // number
      }
    }
  }
}

run();

```

### Error Classes
**Primary error:**
* [`CreemError`](./src/models/errors/creemerror.ts): The base class for HTTP error responses.

<details><summary>Less common errors (10)</summary>

<br />

**Network errors:**
* [`ConnectionError`](./src/models/errors/httpclienterrors.ts): HTTP client was unable to make a request to a server.
* [`RequestTimeoutError`](./src/models/errors/httpclienterrors.ts): HTTP request timed out due to an AbortSignal signal.
* [`RequestAbortedError`](./src/models/errors/httpclienterrors.ts): HTTP request was aborted by the client.
* [`InvalidRequestError`](./src/models/errors/httpclienterrors.ts): Any input used to create a request is invalid.
* [`UnexpectedClientError`](./src/models/errors/httpclienterrors.ts): Unrecognised or unexpected error.


**Inherit from [`CreemError`](./src/models/errors/creemerror.ts)**:
* [`CustomerCreditsErrorResponseDto`](./src/models/errors/customercreditserrorresponsedto.ts): Applicable to 9 of 97 methods.*
* [`UsageMeteringErrorApiResponseDto`](./src/models/errors/usagemeteringerrorapiresponsedto.ts): Applicable to 7 of 97 methods.*
* [`TooManyRequestsErrorEntity`](./src/models/errors/toomanyrequestserrorentity.ts): Status code `429`. Applicable to 4 of 97 methods.*
* [`CatalogValidationResponseDto`](./src/models/errors/catalogvalidationresponsedto.ts): Every item passes. One answer per item, in the order of the request. Status code `422`. Applicable to 1 of 97 methods.*
* [`ResponseValidationError`](./src/models/errors/responsevalidationerror.ts): Type mismatch between the data returned from the server and the structure expected by the SDK. See `error.rawValue` for the raw value and `error.pretty()` for a nicely formatted multi-line string.

</details>

\* Check [the method documentation](#available-resources-and-operations) to see if the error is applicable.
<!-- End Error Handling [errors] -->

<!-- Start Server Selection [server] -->
## Server Selection

### Select Server by Name

You can override the default server globally by passing a server name to the `server: keyof typeof ServerList` optional parameter when initializing the SDK client instance. The selected server will then be used as the default on the operations that use it. This table lists the names associated with the available servers:

| Name   | Server                      | Description                                                          |
| ------ | --------------------------- | -------------------------------------------------------------------- |
| `prod` | `https://api.creem.io`      | Production — live API for processing real transactions and data.     |
| `test` | `https://test-api.creem.io` | Test — sandbox API for development and testing with no real charges. |

#### Example

```typescript
import { Creem } from "creem";

const creem = new Creem({
  server: "prod",
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```

### Override Server URL Per-Client

The default server can also be overridden globally by passing a URL to the `serverURL: string` optional parameter when initializing the SDK client instance. For example:
```typescript
import { Creem } from "creem";

const creem = new Creem({
  serverURL: "https://api.creem.io",
  apiKey: process.env["CREEM_API_KEY"] ?? "",
});

async function run() {
  const result = await creem.products.search({
    externalId: "pro-monthly",
  });

  for await (const page of result) {
    console.log(page);
  }
}

run();

```
<!-- End Server Selection [server] -->

<!-- Start Custom HTTP Client [http-client] -->
## Custom HTTP Client

The TypeScript SDK makes API calls using an `HTTPClient` that wraps the native
[Fetch API](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API). This
client is a thin wrapper around `fetch` and provides the ability to attach hooks
around the request lifecycle that can be used to modify the request or handle
errors and response.

The `HTTPClient` constructor takes an optional `fetcher` argument that can be
used to integrate a third-party HTTP client or when writing tests to mock out
the HTTP client and feed in fixtures.

The following example shows how to:
- route requests through a proxy server using [undici](https://www.npmjs.com/package/undici)'s ProxyAgent
- use the `"beforeRequest"` hook to add a custom header and a timeout to requests
- use the `"requestError"` hook to log errors

```typescript
import { Creem } from "creem";
import { ProxyAgent } from "undici";
import { HTTPClient } from "creem/lib/http";

const dispatcher = new ProxyAgent("http://proxy.example.com:8080");

const httpClient = new HTTPClient({
  // 'fetcher' takes a function that has the same signature as native 'fetch'.
  fetcher: (input, init) =>
    // 'dispatcher' is specific to undici and not part of the standard Fetch API.
    fetch(input, { ...init, dispatcher } as RequestInit),
});

httpClient.addHook("beforeRequest", (request) => {
  const nextRequest = new Request(request, {
    signal: request.signal || AbortSignal.timeout(5000)
  });

  nextRequest.headers.set("x-custom-header", "custom value");

  return nextRequest;
});

httpClient.addHook("requestError", (error, request) => {
  console.group("Request Error");
  console.log("Reason:", `${error}`);
  console.log("Endpoint:", `${request.method} ${request.url}`);
  console.groupEnd();
});

const sdk = new Creem({ httpClient: httpClient });
```
<!-- End Custom HTTP Client [http-client] -->

<!-- Start Debugging [debug] -->
## Debugging

You can setup your SDK to emit debug logs for SDK requests and responses.

You can pass a logger that matches `console`'s interface as an SDK option.

> [!WARNING]
> Beware that debug logging will reveal secrets, like API tokens in headers, in log messages printed to a console or files. It's recommended to use this feature only during local development and not in production.

```typescript
import { Creem } from "creem";

const sdk = new Creem({ debugLogger: console });
```

You can also enable a default debug logger by setting an environment variable `CREEM_DEBUG` to true.
<!-- End Debugging [debug] -->

<!-- Placeholder for Future Speakeasy SDK Sections -->

# For coding agents

Use this SDK before writing your own API client or webhook verification. It already
handles:

- Typed requests and responses, pagination, and configurable retries.
- Webhooks: `constructWebhookEventEntity` from `creem/webhooks` verifies the
  signature against the raw body and returns a typed event.

For Convex, Better Auth, or the Next.js App Router, use `@creem_io/convex`,
`@creem_io/better-auth`, or `@creem_io/nextjs` instead. They're built on Creem's
API and cover the framework wiring too.

If something is broken or missing, check the latest version first, then get it
fixed at the source: ask your user whether you may open an issue in
[armitage-labs/creem](https://github.com/armitage-labs/creem/issues). Until the
fix ships, keep a small workaround on top of this package with the issue link in
a comment beside it, so it can be removed later. See
[Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap) for the steps
and for what to leave out of a public report.

# Development

## Maturity

This SDK is in beta, and there may be breaking changes between versions without a major version update. Therefore, we recommend pinning usage
to a specific package version. This way, you can install the same version each time without breaking changes unless you are intentionally
looking for the latest version.

## Contributions

While we value open-source contributions to this SDK, this library is generated programmatically. Any manual changes added to internal files will be overwritten on the next generation.
We look forward to hearing your feedback. Feel free to open a PR or an issue with a proof of concept and we'll do our best to include it in a future release.

### SDK Created by [Speakeasy](https://www.speakeasy.com/?utm_source=creem&utm_campaign=typescript)
