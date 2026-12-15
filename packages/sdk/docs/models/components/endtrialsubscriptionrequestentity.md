# EndTrialSubscriptionRequestEntity

## Example Usage

```typescript
import { EndTrialSubscriptionRequestEntity } from "creem/models/components";

let value: EndTrialSubscriptionRequestEntity = {
  chargeBehavior: "charge_immediately",
};
```

## Fields

| Field                                                                                                                                                                            | Type                                                                                                                                                                             | Required                                                                                                                                                                         | Description                                                                                                                                                                      | Example                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chargeBehavior`                                                                                                                                                                 | [components.ChargeBehavior](../../models/components/chargebehavior.md)                                                                                                           | :heavy_minus_sign:                                                                                                                                                               | How the first period is paid. `charge_immediately` (the only value, and what an omitted field means) charges the full price of the first period on the saved payment method now. | charge_immediately                                                                                                                                                               |