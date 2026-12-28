# Creem for Hermes Agent

Manage your [Creem](https://creem.io) store from [Hermes Agent](https://hermes-agent.nousresearch.com): look up customers, subscriptions, payments and revenue, create products, checkout links and discounts, and handle refunds and subscription changes.

This package contains configuration only. It connects Hermes to Creem's hosted MCP server at `https://mcp.creem.io/mcp`. It has no executable code, and there is no API key to paste.

## Set up

You need Hermes Agent 1.0.0 or newer and a Creem account. [Sign up](https://creem.io/dashboard) if you don't have one.

Install the package from the Hermes plugin catalog, if Creem is listed there:

```bash
hermes plugins install creem --enable
```

Or install it straight from this repository:

```bash
hermes plugins install armitage-labs/creem/packages/integrations/hermes --enable
```

Then sign in:

```bash
hermes mcp login creem
```

Your browser opens the Creem sign-in. Pick a store, a mode and the permissions Hermes gets. **Live mode is preselected. Pick Test mode to try things out first.**

Start a new Hermes chat and ask:

```text
List my Creem products.
```

The result says which mode it ran in.

## Before you connect a live store

- **Live mode acts on real data and real money.** Depending on the permissions you grant, Hermes can refund payments, cancel or change subscriptions, and edit products, discounts, license keys and webhooks. Some of these can't be undone.
- **Hermes asks before it calls a Creem tool.** The package marks the server as `untrusted`, so Hermes shows you each call and its arguments for approval, and refuses it when nobody can answer.
- **Approve `execute` one call at a time.** Reads, refunds and cancellations all go through this one tool. If you choose **Session** or **Always** for it, later refunds and cancellations run without asking.
- **Creem doesn't ask again.** Creem's own **Ask before risky actions** setting doesn't cover `execute`.
- **Grant only what you need.** For reporting, **View your store** is enough.

## Data

- Tool calls go to `mcp.creem.io`, and sign-in goes to `auth.creem.io`. Hermes stores the sign-in tokens on your machine.
- Results can include customer and transaction data, which your model provider receives.
- Creem logs tool calls and records usage analytics, including the short reason the assistant gives for a call.
- Creem serves the tool list at run time, so it can change without a new version of this package.

To disconnect, open **Settings → Connected apps** in the Creem dashboard.

## Links

- [Hosted MCP documentation](https://docs.creem.io/ai/for-agents/hosted-mcp)
- [Support](mailto:support@creem.io)

## License

MIT
