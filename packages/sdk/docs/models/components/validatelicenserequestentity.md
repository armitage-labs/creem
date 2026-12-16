# ValidateLicenseRequestEntity

## Example Usage

```typescript
import { ValidateLicenseRequestEntity } from "creem/models/components";

let value: ValidateLicenseRequestEntity = {
  key: "<key>",
};
```

## Fields

| Field                                                                   | Type                                                                    | Required                                                                | Description                                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `key`                                                                   | *string*                                                                | :heavy_check_mark:                                                      | The license key to validate.                                            |
| `instanceId`                                                            | *string*                                                                | :heavy_minus_sign:                                                      | Id of the instance to validate. Leave it out to validate the key alone. |