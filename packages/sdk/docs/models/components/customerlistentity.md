# CustomerListEntity

## Example Usage

```typescript
import { CustomerListEntity } from "creem/models/components";

let value: CustomerListEntity = {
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
  ],
};
```

## Fields

| Field                                                                      | Type                                                                       | Required                                                                   | Description                                                                |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pagination`                                                               | [components.PaginationEntity](../../models/components/paginationentity.md) | :heavy_check_mark:                                                         | Pagination details for the list                                            |
| `items`                                                                    | [components.CustomerEntity](../../models/components/customerentity.md)[]   | :heavy_check_mark:                                                         | List of customer items                                                     |