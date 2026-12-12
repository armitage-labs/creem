# ClientLicenseEntity

## Example Usage

```typescript
import { ClientLicenseEntity } from "creem/models/components";

let value: ClientLicenseEntity = {
  id: "<id>",
  mode: "sandbox",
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
};
```

## Fields

| Field                                                                                            | Type                                                                                             | Required                                                                                         | Description                                                                                      | Example                                                                                          |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `id`                                                                                             | *string*                                                                                         | :heavy_check_mark:                                                                               | Unique identifier for the object.                                                                |                                                                                                  |
| `mode`                                                                                           | [components.EnvironmentMode](../../models/components/environmentmode.md)                         | :heavy_check_mark:                                                                               | String representing the environment.                                                             |                                                                                                  |
| `object`                                                                                         | *string*                                                                                         | :heavy_check_mark:                                                                               | A string representing the object's type. Objects of the same type share the same value.          |                                                                                                  |
| `productId`                                                                                      | *string*                                                                                         | :heavy_check_mark:                                                                               | The ID of the product this license belongs to.                                                   | prod_abc123                                                                                      |
| `status`                                                                                         | [components.LicenseStatus](../../models/components/licensestatus.md)                             | :heavy_check_mark:                                                                               | The current status of the license key.                                                           |                                                                                                  |
| `key`                                                                                            | *string*                                                                                         | :heavy_check_mark:                                                                               | The license key.                                                                                 | ABC123-XYZ456-XYZ456-XYZ456                                                                      |
| `activation`                                                                                     | *number*                                                                                         | :heavy_check_mark:                                                                               | The number of instances that this license key was activated.                                     | 5                                                                                                |
| `activationLimit`                                                                                | *number*                                                                                         | :heavy_minus_sign:                                                                               | The activation limit. Null if activations are unlimited.                                         | 1                                                                                                |
| `expiresAt`                                                                                      | [Date](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date)    | :heavy_minus_sign:                                                                               | The date the license key expires. Null if it does not have an expiration date.                   | 2023-09-13T00:00:00Z                                                                             |
| `createdAt`                                                                                      | [Date](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date)    | :heavy_check_mark:                                                                               | The creation date of the license key.                                                            | 2023-09-13T00:00:00Z                                                                             |
| `instance`                                                                                       | [components.ClientLicenseEntityInstance](../../models/components/clientlicenseentityinstance.md) | :heavy_minus_sign:                                                                               | Associated license instances.                                                                    |                                                                                                  |
| `storeId`                                                                                        | *string*                                                                                         | :heavy_check_mark:                                                                               | The ID of the store this license belongs to.                                                     | sto_abc123                                                                                       |