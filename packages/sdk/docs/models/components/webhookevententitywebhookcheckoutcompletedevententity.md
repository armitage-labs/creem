# WebhookEventEntityWebhookCheckoutCompletedEventEntity

## Example Usage

```typescript
import { WebhookEventEntityWebhookCheckoutCompletedEventEntity } from "creem/models/components";

let value: WebhookEventEntityWebhookCheckoutCompletedEventEntity = {
  id: "<id>",
  eventType: "checkout.completed",
  createdAt: 1911.7,
  object: {
    id: "<id>",
    mode: "sandbox",
    object: "<value>",
    status: "completed",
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
      billingPeriod: "every-three-months",
      recurringInterval: "month",
      recurringIntervalCount: 3,
      trialPeriodDays: 7,
      trialPrice: 100,
      suggestedPrice: 2500,
      status: "archived",
      taxMode: "exclusive",
      businessNetPricing: false,
      taxCategory: "saas",
      productUrl: "https://creem.io/product/prod_123123123123",
      defaultSuccessUrl: "https://example.com/?status=successful",
      externalId: "pro-monthly",
      metadata: {
        "plan": "pro",
      },
      createdAt: new Date("2023-01-01T00:00:00Z"),
      updatedAt: new Date("2023-01-01T00:00:00Z"),
    },
    customPrice: 1500,
    trialPeriodDays: 92,
    order: {
      id: "<id>",
      mode: "prod",
      object: "<value>",
      product: "Elegant Rubber Car",
      transaction: "tx_1234567890",
      discount: "dis_1234567890",
      amount: 2000,
      subTotal: 1800,
      taxAmount: 200,
      discountAmount: 100,
      amountDue: 1900,
      amountPaid: 1900,
      currency: "USD",
      fxAmount: 128195,
      fxCurrency: "SEK",
      fxRate: 10.42,
      fxTaxAmount: 32049,
      fxDiscountAmount: 12820,
      fxAmountDue: 160244,
      fxAmountPaid: 160244,
      status: "paid",
      type: "recurring",
      createdAt: new Date("2023-09-13T00:00:00Z"),
      updatedAt: new Date("2023-09-13T00:00:00Z"),
      recovered: false,
    },
    subscription: {
      id: "<id>",
      mode: "sandbox",
      object: "subscription",
      product: "Modern Bronze Towels",
      customer: {
        id: "<id>",
        mode: "sandbox",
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
      status: "active",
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
    },
    customer: "<value>",
    successUrl: "https://example.com/return",
    licenseKeys: [
      {
        id: "<id>",
        mode: "prod",
        object: "<value>",
        productId: "prod_abc123",
        status: "expired",
        key: "ABC123-XYZ456-XYZ456-XYZ456",
        activation: 5,
        activationLimit: 1,
        expiresAt: new Date("2023-09-13T00:00:00Z"),
        createdAt: new Date("2023-09-13T00:00:00Z"),
        instance: {
          id: "<id>",
          mode: "prod",
          object: "license-instance",
          name: "My Customer License Instance",
          status: "active",
          createdAt: new Date("2023-09-13T00:00:00Z"),
        },
      },
    ],
    metadata: {
      "userId": "user_123",
      "visitCount": 42,
      "lastVisit": "2023-04-01",
    },
    discount: {
      id: "dis_3e6Z6TzvHKdsjEgXnGDEp0",
      discountCode: "HOLIDAY2024",
    },
  },
};
```

## Fields

| Field                                                                                                                              | Type                                                                                                                               | Required                                                                                                                           | Description                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                                                                                               | *string*                                                                                                                           | :heavy_check_mark:                                                                                                                 | Unique identifier for the event.                                                                                                   |
| `eventType`                                                                                                                        | [components.WebhookCheckoutCompletedEventEntityEventType](../../models/components/webhookcheckoutcompletedevententityeventtype.md) | :heavy_check_mark:                                                                                                                 | The event name.                                                                                                                    |
| `createdAt`                                                                                                                        | *number*                                                                                                                           | :heavy_check_mark:                                                                                                                 | Creation date of the event.                                                                                                        |
| `object`                                                                                                                           | [components.CheckoutEntity](../../models/components/checkoutentity.md)                                                             | :heavy_check_mark:                                                                                                                 | Object related to the event.                                                                                                       |