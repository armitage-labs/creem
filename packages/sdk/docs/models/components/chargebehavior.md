# ChargeBehavior

How the first period is paid. `charge_immediately` (the only value, and what an omitted field means) charges the full price of the first period on the saved payment method now.

## Example Usage

```typescript
import { ChargeBehavior } from "creem/models/components";

let value: ChargeBehavior = "charge_immediately";
```

## Values

```typescript
"charge_immediately"
```