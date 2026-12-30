# WebhookEventType

Event types delivered to this endpoint. An empty list means every event type.

## Example Usage

```typescript
import { WebhookEventType } from "creem/models/components";

let value: WebhookEventType = "subscription.trialing";

// Open enum: unrecognized values are captured as Unrecognized<string>
```

## Values

```typescript
"checkout.completed" | "refund.created" | "dispute.created" | "subscription.active" | "subscription.trialing" | "subscription.canceled" | "subscription.scheduled_cancel" | "subscription.paid" | "subscription.expired" | "subscription.unpaid" | "subscription.update" | "subscription.past_due" | "subscription.paused" | "customer_credits.exhausted" | "credits.granted" | "credits.consumed" | "credits.reversed" | "credits.auto_recharged" | "marketplace.grant.requested" | Unrecognized<string>
```