# CREEM for Hermes Agent

Manage your [CREEM](https://creem.io) store from [Hermes Agent](https://hermes-agent.nousresearch.com): look up customers, subscriptions, payments and revenue, create products, checkout links and discounts, and handle refunds and subscription changes.

This package contains configuration only. It connects Hermes to CREEM's hosted MCP server at `https://mcp.creem.io/mcp`. It has no executable code, and there is no API key to paste.

## Get started

You need Hermes Agent 1.0.0 or newer and a CREEM account. [Sign up](https://creem.io/dashboard) if you don't have one.

### 1. Install and enable the plugin

In the Hermes app, find CREEM in the plugin catalog, install it and enable it. Or use the terminal:

```bash
hermes plugins install creem --enable
```

You can also install it straight from this repository:

```bash
hermes plugins install armitage-labs/creem/packages/integrations/hermes --enable
```

### 2. Sign in to CREEM

Enabling the plugin doesn't connect it to your store yet. You need to sign in once.

In the Hermes app:

1. Open **Connections** and select CREEM.
2. Make sure **Available to this agent** is on.
3. Click **Authenticate**. If you don't see that button, open the **⋯** menu and choose **Reconnect**.

Hermes can show **Connected** before you've signed in. If **Tool permissions** says **Review all 0**, sign-in isn't finished yet.

If **Authenticate** opens a blank page, use the terminal instead, on the computer that runs Hermes:

```bash
hermes mcp login creem
```

Your browser opens the CREEM sign-in. Pick a store, a mode and the permissions Hermes gets, then click **Allow**. **Live mode is preselected. Pick Test mode to try things out first.**

### 3. Ask Hermes about your store

Start a **new** Hermes chat, because chats that were already open may not see the connection. Then ask:

```text
List my CREEM products.
```

Hermes asks before it runs the CREEM tool. Approve it **once**, not for the session or always. The result says which mode it ran in.

### What you can ask

- "How much revenue did I make this month?"
- "Create a $29 monthly product and give me a checkout link."
- "Make a 20% launch discount."
- "Is this customer's subscription active?"
- "Refund this customer's last payment."

What works depends on the permissions you granted. Scheduled jobs can't use CREEM by default, because nobody is there to approve the call.

To change mode later, ask Hermes, for example "switch CREEM to live mode", or use **Settings → Connected apps** in the CREEM dashboard.

## Before you connect a live store

- **Live mode acts on real data and real money.** Depending on the permissions you grant, Hermes can refund payments, cancel or change subscriptions, and edit products, discounts, license keys and webhooks. Some of these can't be undone.
- **Hermes asks before it calls a CREEM tool.** The package marks the server as `untrusted`, so Hermes shows you each call and its arguments for approval, and refuses it when nobody can answer.
- **Approve `execute` one call at a time.** Reads, refunds and cancellations all go through this one tool. If you choose **Session** or **Always** for it, later refunds and cancellations run without asking.
- **CREEM doesn't ask again.** CREEM's own **Ask before risky actions** setting doesn't cover `execute`.
- **Grant only what you need.** For reporting, **View your store** is enough.

## Data

- Tool calls go to `mcp.creem.io`, and sign-in goes to `auth.creem.io`. Hermes stores the sign-in tokens on your machine.
- Results can include customer and transaction data, which your model provider receives.
- CREEM logs tool calls and records usage analytics, including the short reason the assistant gives for a call.
- CREEM serves the tool list at run time, so it can change without a new version of this package.

To disconnect, open **Settings → Connected apps** in the CREEM dashboard.

## Links

- [Hosted MCP documentation](https://docs.creem.io/ai/for-agents/hosted-mcp)
- [Support](mailto:support@creem.io)

## License

MIT
