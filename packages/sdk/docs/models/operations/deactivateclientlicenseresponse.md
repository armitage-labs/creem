# DeactivateClientLicenseResponse

## Example Usage

```typescript
import { DeactivateClientLicenseResponse } from "creem/models/operations";

let value: DeactivateClientLicenseResponse = {
  headers: {
    "key": [],
    "key1": [
      "<value 1>",
      "<value 2>",
      "<value 3>",
    ],
    "key2": [
      "<value 1>",
      "<value 2>",
    ],
  },
  result: {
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
    storeId: "sto_abc123",
  },
};
```

## Fields

| Field                                                                            | Type                                                                             | Required                                                                         | Description                                                                      |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `headers`                                                                        | Record<string, *string*[]>                                                       | :heavy_check_mark:                                                               | N/A                                                                              |
| `result`                                                                         | [components.ClientLicenseEntity](../../models/components/clientlicenseentity.md) | :heavy_check_mark:                                                               | N/A                                                                              |