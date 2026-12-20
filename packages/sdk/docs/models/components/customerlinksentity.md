# CustomerLinksEntity

## Example Usage

```typescript
import { CustomerLinksEntity } from "creem/models/components";

let value: CustomerLinksEntity = {
  customerPortalLink: "<value>",
  expiresAt: new Date("2025-08-04T15:14:54.451Z"),
};
```

## Fields

| Field                                                                                                                      | Type                                                                                                                       | Required                                                                                                                   | Description                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `customerPortalLink`                                                                                                       | *string*                                                                                                                   | :heavy_check_mark:                                                                                                         | Customer portal link.                                                                                                      |
| `expiresAt`                                                                                                                | [Date](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date)                              | :heavy_check_mark:                                                                                                         | When the link stops signing the customer in. It can stay valid longer if Creem emails the customer a link in the meantime. |