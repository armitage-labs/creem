# ListCustomersResponse

## Example Usage

```typescript
import { ListCustomersResponse } from "creem/models/operations";

let value: ListCustomersResponse = {
  result: {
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
  },
};
```

## Fields

| Field                                                                          | Type                                                                           | Required                                                                       | Description                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `result`                                                                       | [components.CustomerListEntity](../../models/components/customerlistentity.md) | :heavy_check_mark:                                                             | N/A                                                                            |