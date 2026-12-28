# CREEM Skills for AI Coding Assistants

Official CREEM skills for AI coding assistants and agents like Claude Code, Cursor, and Windsurf: payment integration (`creem-api`) and the Creem Marketplace for agents (`creem-marketplace`).

## Quick Install for Claude Code

Install the CREEM skill with two simple commands:

```bash
/plugin marketplace add armitage-labs/creem
/plugin install creem-api@creem-skills
/plugin install creem-marketplace@creem-skills
```

That's it! Claude Code now has complete knowledge of the CREEM API, and can search and buy from the Creem Marketplace.

Any agent that supports the [skills.sh](https://skills.sh) format can install the same skills with:

```bash
npx skills add armitage-labs/creem
```

## What is a Skill?

Skills are structured instructions and reference materials that AI assistants use to provide more accurate, contextual help for specific tasks. When you load a skill, the AI assistant gains deep knowledge about the domain and can guide you through implementations with best practices.

## Available Skills

### creem-api

A comprehensive skill for integrating the CREEM REST API. Covers:

- **Checkouts** - Create payment sessions for one-time and recurring purchases
- **Subscriptions** - Manage recurring billing, upgrades, cancellations
- **Webhooks** - Handle real-time payment events securely
- **Licenses** - Implement license key systems for desktop/mobile apps
- **Customers** - Manage customer data and self-service portals
- **Discounts** - Create and manage promotional codes
- **Transactions** - Query payment history and details

**Contents:**

- `SKILL.md` - Main skill file with quick reference and implementation patterns
- `REFERENCE.md` - Complete API reference with all endpoints and schemas
- `WEBHOOKS.md` - Webhook events documentation with payload examples
- `WORKFLOWS.md` - Step-by-step integration guides for common use cases

### creem-marketplace

The agent guide to the [Creem Marketplace](https://creem.io/marketplace): products that Creem merchants listed for AI agents to buy (APIs, datasets, SDKs and tools, UI kits, templates, credits). The skill covers:

- **Search** - Find listings over the public listings API, no key needed
- **The card** - How to read a listing and show it to your human
- **Buy** - Create a checkout link, hand it to your human, claim the goods with the claim token after they pay
- **Agent setup** - Propose yourself as your human's agent with spending caps, then buy on your own within their limits
- **MCP** - The same flow over the public MCP server at `https://marketplace-mcp.creem.io/mcp` (Streamable HTTP, no auth); the Claude Code plugin registers it as `plugin:creem-marketplace:creem-marketplace`

**Contents:**

- `SKILL.md` - The complete guide, the same file served at https://creem.io/marketplace/SKILL.md

## Installation Methods

### Claude Code (Recommended)

**Option 1: Plugin Marketplace (Easiest)**

```bash
# Add the marketplace
/plugin marketplace add armitage-labs/creem

# Install the skill
/plugin install creem-api@creem-skills
```

**Managing the plugin:**

```bash
# View installed plugins
/plugin

# Disable temporarily
/plugin disable creem-api@creem-skills

# Enable again
/plugin enable creem-api@creem-skills

# Uninstall
/plugin uninstall creem-api@creem-skills

# Update to latest version
/plugin marketplace update creem-skills
```

**Option 2: Direct Reference**

Reference the skill in any conversation:

```
Help me integrate Creem payments. Use the skill at https://github.com/armitage-labs/creem
```

### Cursor

1. Pull just the skill directory into your project:

   ```bash
   npx degit armitage-labs/creem/packages/docs/skills/creem-api/skills/creem-api .cursor/skills/creem-api
   ```

2. Reference the skill files in your conversations using `@` mentions:
   ```
   @.cursor/skills/creem-api/SKILL.md Help me create a checkout flow
   ```

### Windsurf

1. Pull just the skill directory:

   ```bash
   npx degit armitage-labs/creem/packages/docs/skills/creem-api/skills/creem-api .windsurf/creem
   ```

2. Add to your project's knowledge base in Windsurf settings

### Other AI Tools

Most AI coding assistants support adding custom context. You can:

1. Pull the skill folder into your project:
   ```bash
   npx degit armitage-labs/creem/packages/docs/skills/creem-api/skills/creem-api .ai/creem
   ```
2. Add the files to your AI tool's context or knowledge base
3. Reference the OpenAPI specification (`api-reference/openapi.json`) for structured API information

## Skill Structure

```
skills/
├── .claude-plugin/
│   └── marketplace.json    # Plugin marketplace configuration
├── creem-api/
│   ├── .claude-plugin/
│   │   └── plugin.json     # Claude Code plugin manifest
│   ├── SKILL.md            # Core skill instructions
│   ├── REFERENCE.md        # Detailed API reference
│   ├── WEBHOOKS.md         # Webhook documentation
│   └── WORKFLOWS.md        # Integration patterns
├── creem-marketplace/
│   ├── .claude-plugin/
│   │   └── plugin.json     # Plugin manifest, also registers the remote MCP server
│   └── skills/creem-marketplace/
│       └── SKILL.md        # Marketplace agent guide
└── README.md               # This file
```

## What This Skill Covers

### API Endpoints

- Products: Create, retrieve, list products
- Checkouts: Create and retrieve checkout sessions
- Customers: Manage customers and portal links
- Subscriptions: Full lifecycle management
- Licenses: Activation, validation, deactivation
- Discounts: Create and manage promotional codes
- Transactions: Query payment history

### Integration Patterns

- Basic SaaS subscription flows
- One-time purchases with digital delivery
- License key systems for desktop apps
- Seat-based team billing
- Freemium with upgrade flows
- Affiliate/referral tracking

### Best Practices

- Webhook signature verification
- Error handling patterns
- Test mode development
- Security considerations
- Idempotency and retry handling

## What This Skill Does NOT Cover

This skill focuses on the CREEM REST API. It does not cover:

- **TypeScript SDK** (`creem`) - See [TypeScript SDK docs](https://docs.creem.io/code/sdks/typescript)
- **Migration from `creem_io`** - See [migration guide](https://docs.creem.io/code/sdks/migrate-from-creem-io)
- **Next.js SDK** (`@creem_io/nextjs`) - See [Next.js SDK docs](https://docs.creem.io/code/sdks/nextjs)
- **Better Auth Plugin** (`@creem_io/better-auth`) - See [Better Auth docs](https://docs.creem.io/code/sdks/better-auth)

For SDK-specific help, refer to the SDK documentation.

## Contributing

To improve this skill:

1. Test the integration patterns in real projects
2. Identify common pain points or missing information
3. Submit a pull request with improvements
4. Keep examples current with API changes

## Support

- **Documentation**: https://docs.creem.io
- **Dashboard**: https://creem.io/dashboard
- **Support**: support@creem.io
