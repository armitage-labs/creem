# TransactionListEntity

## Example Usage

```typescript
import { TransactionListEntity } from "creem/models/components";

let value: TransactionListEntity = {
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
      mode: "test",
      object: "transaction",
      amount: 2000,
      amountPaid: 2000,
      discountAmount: 2000,
      currency: "USD",
      type: "invoice",
      taxCountry: "US",
      taxAmount: 2000,
      status: "canceled",
      refundedAmount: 2000,
      createdAt: 8206.71,
    },
  ],
};
```

## Fields

| Field                                                                          | Type                                                                           | Required                                                                       | Description                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `pagination`                                                                   | [components.PaginationEntity](../../models/components/paginationentity.md)     | :heavy_check_mark:                                                             | Pagination details for the list                                                |
| `items`                                                                        | [components.TransactionEntity](../../models/components/transactionentity.md)[] | :heavy_check_mark:                                                             | List of transactions items                                                     |