# EndSubscriptionTrialRequest

## Example Usage

```typescript
import { EndSubscriptionTrialRequest } from "creem/models/operations";

let value: EndSubscriptionTrialRequest = {
  id: "<id>",
};
```

## Fields

| Field                                                                                                        | Type                                                                                                         | Required                                                                                                     | Description                                                                                                  |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `id`                                                                                                         | *string*                                                                                                     | :heavy_check_mark:                                                                                           | The unique identifier of the subscription                                                                    |
| `endTrialSubscriptionRequestEntity`                                                                          | [components.EndTrialSubscriptionRequestEntity](../../models/components/endtrialsubscriptionrequestentity.md) | :heavy_minus_sign:                                                                                           | How the first period is paid; may be omitted                                                                 |