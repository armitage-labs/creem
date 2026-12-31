# CREEM Skills for AI Coding Assistants

Official CREEM payment integration skills for AI coding assistants like Claude Code, Cursor, and Windsurf.

## Quick Install for Claude Code

Install the CREEM skill with two simple commands:

```bash
/plugin marketplace add armitage-labs/creem
/plugin install creem-api@creem-skills
```

That's it! Claude Code now has complete knowledge of the CREEM API.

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

The skill picks the CREEM package for the project's stack, and its reference files describe the REST API and webhooks. The full guides for each package live in the docs:

- **Convex component** (`@creem_io/convex`) - See [Convex docs](https://docs.creem.io/code/sdks/convex/integration)
- **TypeScript SDK** (`creem`) - See [TypeScript SDK docs](https://docs.creem.io/code/sdks/typescript)
- **Migration from `creem_io`** - See [migration guide](https://docs.creem.io/code/sdks/migrate-from-creem-io)
- **Next.js SDK** (`@creem_io/nextjs`) - See [Next.js SDK docs](https://docs.creem.io/code/sdks/nextjs)
- **Better Auth Plugin** (`@creem_io/better-auth`) - See [Better Auth docs](https://docs.creem.io/code/sdks/better-auth)

If a package has a bug or lacks a feature, see [Report a gap](https://docs.creem.io/ai/for-agents/report-a-gap).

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
