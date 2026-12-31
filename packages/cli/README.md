# Creem CLI

The Creem CLI lets you manage products, customers, subscriptions, and transactions directly from the terminal. It's designed for both human developers and AI agents building automation workflows.

**Full documentation: [docs.creem.io/code/cli](https://docs.creem.io/code/cli).**

| I want to…                                  | Go here                                                               |
| ------------------------------------------- | --------------------------------------------------------------------- |
| Install and authenticate                    | [Setup guide](https://docs.creem.io/code/cli#installation)            |
| Browse and manage my store interactively    | [Interactive guide](https://docs.creem.io/ai/for-humans/cli)          |
| Build automation or give an AI agent access | [Agent guide](https://docs.creem.io/ai/for-agents/cli)                |
| Find commands, flags, and request examples  | [Command reference](https://docs.creem.io/code/cli#command-reference) |

## Quick start

Choose your installation method. npm and npx require Node.js 22 or newer.

**Homebrew (macOS/Linux)**

```sh
brew tap armitage-labs/creem
brew install creem
```

**npm**

```sh
npm install -g @creem_io/cli
```

**npx (without a global install)**

```sh
npx @creem_io/cli --help
```

Log in with your API key, then browse your store or run a command:

```sh
creem login
creem products
creem products list --json
creem listen --forward-to http://localhost:3000/api/webhooks
creem --help
```

`creem listen` receives your store's webhooks on your machine (no tunnel, no deploy) and
forwards them to a local URL with the real `creem-signature` header.

If using npx, replace `creem` with `npx @creem_io/cli` in these examples.
For automation, provide `CREEM_API_KEY` through your environment or secret store;
see the [agent guide](https://docs.creem.io/ai/for-agents/cli) for authentication,
JSON output, and error handling. `creem catalog promote`, `link` and `unlink` work on
the store's test and live sides together: they read `CREEM_LIVE_API_KEY` and
`CREEM_TEST_API_KEY` (else the current key of that environment, else a masked prompt
in a terminal), and promote waits 90 s per page unless `--timeout` is given.

## For coding agents

Use the CLI before writing scripts against the Creem API. It already handles:

- Catalog changes from a file, and promoting a catalog from test to live
  (`creem catalog`).
- Moving a catalog from another billing provider (`creem migrate`).
- Signed webhooks on localhost without a tunnel (`creem listen`).
- `--json` output, structured errors on standard error, and exit codes per kind of
  failure.

If something is broken or missing, check the latest version first, then get it
fixed at the source: ask your user whether you may open an issue or a pull request in
[armitage-labs/creem](https://github.com/armitage-labs/creem/issues). Until the
fix ships, keep a small workaround on top of this package with the issue link in
a comment beside it, so it can be removed later. See
[Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap) for the steps
and for what to leave out of a public report.

## Contributing

See the repository [contributing guide](../../CONTRIBUTING.md) and
[CLI development instructions](./AGENTS.md) for setup and validation.
