# WebhookEventEntityWebhookSubscriptionScheduledCancelEventEntity

## Example Usage

```typescript
import { WebhookEventEntityWebhookSubscriptionScheduledCancelEventEntity } from "creem/models/components";

let value: WebhookEventEntityWebhookSubscriptionScheduledCancelEventEntity = {
  id: "<id>",
  eventType: "subscription.scheduled_cancel",
  createdAt: 7824.51,
  object: {
    id: "<id>",
    mode: "test",
    object: "subscription",
    product: {
      id: "<id>",
      mode: "sandbox",
      object: "<value>",
      name: "<value>",
      description: "This is a sample product description.",
      imageUrl: "https://example.com/image.jpg",
      imageUrls: [
        "https://example.com/image.jpg",
      ],
      features: [
        {
          id: "feat_abc123",
          type: "githubRepository",
          description: "Access to premium course materials.",
          externalId: "pro-credits",
          customerCredits: {
            amount: "100",
            unitLabel: "tokens",
            bucketName: "images",
            requiresModeration: false,
            resetsEachPeriod: false,
          },
          licenseKey: {
            activationLimit: 3,
            expiry: {
              interval: "month",
              intervalCount: 1,
            },
          },
          privateNote: "Thanks for your purchase! Your access code is XYZ123.",
          file: {
            files: [],
          },
        },
      ],
      usagePrices: [
        {
          id: "price_abc123",
          meterId: "mtr_abc123",
          unitPrice: 0.002,
          freeAllowance: 1000,
          cap: 50000,
          settlementMode: "prepaid",
          targetAccount: "per_unit",
          targetAccountName: "images",
          trialUsageMode: "free",
        },
      ],
      price: 400,
      currency: "USD",
      billingType: "onetime",
      billingPeriod: "custom",
      recurringInterval: "month",
      recurringIntervalCount: 3,
      trialPeriodDays: 7,
      trialPrice: 100,
      suggestedPrice: 2500,
      status: "archived",
      taxMode: "exclusive",
      businessNetPricing: false,
      taxCategory: "digital-goods-service",
      productUrl: "https://creem.io/product/prod_123123123123",
      defaultSuccessUrl: "https://example.com/?status=successful",
      externalId: "pro-monthly",
      metadata: {
        "plan": "pro",
      },
      createdAt: new Date("2023-01-01T00:00:00Z"),
      updatedAt: new Date("2023-01-01T00:00:00Z"),
    },
    customer: {
      id: "<id>",
      mode: "test",
      object: "<value>",
      email: "user@example.com",
      name: "John Doe",
      metadata: {
        "key": "value",
      },
      country: "US",
      externalId: "user-42",
      createdAt: new Date("2023-01-01T00:00:00Z"),
      updatedAt: new Date("2023-01-01T00:00:00Z"),
    },
    collectionMethod: "charge_automatically",
    status: "unpaid",
    lastTransactionId: "tran_3e6Z6TzvHKdsjEgXnGDEp0",
    lastTransaction: {
      id: "<id>",
      mode: "test",
      object: "transaction",
      amount: 2000,
      amountPaid: 2000,
      discountAmount: 2000,
      currency: "USD",
      type: "invoice",
      taxCountry: "US",
      taxAmount: 2000,
      status: "uncollectible",
      refundedAmount: 2000,
      createdAt: 6896.2,
    },
    lastTransactionDate: new Date("2024-09-12T12:34:56Z"),
    nextTransactionDate: new Date("2024-09-12T12:34:56Z"),
    currentPeriodStartDate: new Date("2024-09-12T12:34:56Z"),
    currentPeriodEndDate: new Date("2024-09-12T12:34:56Z"),
    canceledAt: new Date("2024-09-12T12:34:56Z"),
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-09-12T12:34:56Z"),
    discount: {
      id: "dis_3e6Z6TzvHKdsjEgXnGDEp0",
      discountCode: "HOLIDAY2024",
    },
    metadata: {
      "userId": "user_123",
      "plan": "pro",
    },
    recovered: false,
    nextCharge: {
      amount: 2420,
      subtotal: 2500,
      discountAmount: 500,
      taxAmount: 420,
      taxRate: 0.21,
      currency: "EUR",
      date: new Date("2027-01-15T10:00:00.000Z"),
    },
  },
};
```

## Fields

| Field                                                                                                                                                                                      | Type                                                                                                                                                                                       | Required                                                                                                                                                                                   | Description                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                                                                                                                                                                                       | *string*                                                                                                                                                                                   | :heavy_check_mark:                                                                                                                                                                         | Unique identifier for the event.                                                                                                                                                           |
| `eventType`                                                                                                                                                                                | [components.WebhookSubscriptionScheduledCancelEventEntityWebhookEventEntityEventType](../../models/components/webhooksubscriptionscheduledcancelevententitywebhookevententityeventtype.md) | :heavy_check_mark:                                                                                                                                                                         | The event name.                                                                                                                                                                            |
| `createdAt`                                                                                                                                                                                | *number*                                                                                                                                                                                   | :heavy_check_mark:                                                                                                                                                                         | Creation date of the event.                                                                                                                                                                |
| `object`                                                                                                                                                                                   | [components.WebhookSubscriptionEntity](../../models/components/webhooksubscriptionentity.md)                                                                                               | :heavy_check_mark:                                                                                                                                                                         | Object related to the event.                                                                                                                                                               |