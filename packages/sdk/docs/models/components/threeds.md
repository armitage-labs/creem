# ThreeDs

Ask for 3D Secure on this checkout's card payment. `requested`: run 3DS. `required`: the payment must pass 3DS. Omit or null for the store's default.

## Example Usage

```typescript
import { ThreeDs } from "creem/models/components";

let value: ThreeDs = "requested";
```

## Values

```typescript
"requested" | "required"
```