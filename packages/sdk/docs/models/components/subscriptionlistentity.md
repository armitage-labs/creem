# SubscriptionListEntity

## Example Usage

```typescript
import { SubscriptionListEntity } from "creem/models/components";

let value: SubscriptionListEntity = {
  pagination: {
    totalRecords: 0,
    totalPages: 0,
    currentPage: 1,
    nextPage: 2,
    prevPage: null,
  },
  items: [
    {
      id: "<id>",
      mode: "prod",
      object: "subscription",
      product: "Incredible Bronze Keyboard",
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
      status: "scheduled_cancel",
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
  ],
};
```

## Fields

| Field                                                                            | Type                                                                             | Required                                                                         | Description                                                                      |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pagination`                                                                     | [components.PaginationEntity](../../models/components/paginationentity.md)       | :heavy_check_mark:                                                               | Pagination details for the list                                                  |
| `items`                                                                          | [components.SubscriptionEntity](../../models/components/subscriptionentity.md)[] | :heavy_check_mark:                                                               | List of subscription items                                                       |