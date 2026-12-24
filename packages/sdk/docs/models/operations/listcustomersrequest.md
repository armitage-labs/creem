# ListCustomersRequest

## Example Usage

```typescript
import { ListCustomersRequest } from "creem/models/operations";

let value: ListCustomersRequest = {};
```

## Fields

| Field                                            | Type                                             | Required                                         | Description                                      | Example                                          |
| ------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------ |
| `pageNumber`                                     | *number*                                         | :heavy_minus_sign:                               | The page number for pagination.                  | 1                                                |
| `pageSize`                                       | *number*                                         | :heavy_minus_sign:                               | The number of items per page.                    | 50                                               |
| `email`                                          | *string*                                         | :heavy_minus_sign:                               | Exact customer email address (case-insensitive). |                                                  |