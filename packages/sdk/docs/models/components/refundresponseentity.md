# RefundResponseEntity

## Example Usage

```typescript
import { RefundResponseEntity } from "creem/models/components";

let value: RefundResponseEntity = {
  status: "succeeded",
  transactionId: "tran_1234567890",
  amount: 1000,
  currency: "USD",
};
```

## Fields

| Field                                                                                                   | Type                                                                                                    | Required                                                                                                | Description                                                                                             | Example                                                                                                 |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `status`                                                                                                | [components.RefundStatus](../../models/components/refundstatus.md)                                      | :heavy_check_mark:                                                                                      | Status of the refund. `pending` and `requiresAction` represent non-terminal provider processing states. |                                                                                                         |
| `transactionId`                                                                                         | *string*                                                                                                | :heavy_check_mark:                                                                                      | The transaction being refunded.                                                                         | tran_1234567890                                                                                         |
| `amount`                                                                                                | *number*                                                                                                | :heavy_check_mark:                                                                                      | The amount requested for refund in minor units of currency.                                             | 1000                                                                                                    |
| `currency`                                                                                              | *string*                                                                                                | :heavy_check_mark:                                                                                      | The currency of the refunded transaction.                                                               | USD                                                                                                     |