# OrderListEntity

## Example Usage

```typescript
import { OrderListEntity } from "creem/models/components";

let value: OrderListEntity = {
  pagination: {
    totalRecords: 0,
    totalPages: 0,
    currentPage: 1,
    nextPage: 2,
    prevPage: null,
  },
  items: [],
};
```

## Fields

| Field                                                                      | Type                                                                       | Required                                                                   | Description                                                                |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pagination`                                                               | [components.PaginationEntity](../../models/components/paginationentity.md) | :heavy_check_mark:                                                         | Pagination details for the list                                            |
| `items`                                                                    | [components.OrderEntity](../../models/components/orderentity.md)[]         | :heavy_check_mark:                                                         | List of order items                                                        |