# CheckoutEntity

## Example Usage

```typescript
import { CheckoutEntity } from "creem/models/components";

let value: CheckoutEntity = {
  id: "<id>",
  mode: "prod",
  object: "<value>",
  status: "completed",
  product: {
    id: "<id>",
    mode: "sandbox",
    object: "<value>",
    name: "<value>",
    description: "This is a sample product description.",
    imageUrl: "https://example.com/image.jpg",
    imageUrls: [
      "https://example.com/image.jpg",
    ],
    features: [
      {
        id: "feat_abc123",
        type: "githubRepository",
        description: "Access to premium course materials.",
        externalId: "pro-credits",
        customerCredits: {
          amount: "100",
          unitLabel: "tokens",
          bucketName: "images",
          requiresModeration: false,
          resetsEachPeriod: false,
        },
        licenseKey: {
          activationLimit: 3,
          expiry: {
            interval: "month",
            intervalCount: 1,
          },
        },
        privateNote: "Thanks for your purchase! Your access code is XYZ123.",
        file: {
          files: [],
        },
      },
    ],
    usagePrices: [
      {
        id: "price_abc123",
        meterId: "mtr_abc123",
        unitPrice: 0.002,
        freeAllowance: 1000,
        cap: 50000,
        settlementMode: "prepaid",
        targetAccount: "per_unit",
        targetAccountName: "images",
        trialUsageMode: "free",
      },
    ],
    price: 400,
    currency: "USD",
    billingType: "onetime",
    billingPeriod: "every-three-months",
    recurringInterval: "month",
    recurringIntervalCount: 3,
    trialPeriodDays: 7,
    trialPrice: 100,
    suggestedPrice: 2500,
    status: "archived",
    taxMode: "exclusive",
    businessNetPricing: false,
    taxCategory: "saas",
    productUrl: "https://creem.io/product/prod_123123123123",
    defaultSuccessUrl: "https://example.com/?status=successful",
    externalId: "pro-monthly",
    metadata: {
      "plan": "pro",
    },
    createdAt: new Date("2023-01-01T00:00:00Z"),
    updatedAt: new Date("2023-01-01T00:00:00Z"),
  },
  customPrice: 1500,
  trialPeriodDays: 92,
  order: {
    id: "<id>",
    mode: "prod",
    object: "<value>",
    product: "Elegant Rubber Car",
    transaction: "tx_1234567890",
    discount: "dis_1234567890",
    amount: 2000,
    subTotal: 1800,
    taxAmount: 200,
    discountAmount: 100,
    amountDue: 1900,
    amountPaid: 1900,
    currency: "USD",
    fxAmount: 128195,
    fxCurrency: "SEK",
    fxRate: 10.42,
    fxTaxAmount: 32049,
    fxDiscountAmount: 12820,
    fxAmountDue: 160244,
    fxAmountPaid: 160244,
    status: "paid",
    type: "recurring",
    createdAt: new Date("2023-09-13T00:00:00Z"),
    updatedAt: new Date("2023-09-13T00:00:00Z"),
    recovered: false,
  },
  subscription: "<value>",
  customer: "<value>",
  successUrl: "https://example.com/return",
  licenseKeys: [
    {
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
    },
  ],
  metadata: {
    "userId": "user_123",
    "visitCount": 42,
    "lastVisit": "2023-04-01",
  },
  discount: {
    id: "dis_3e6Z6TzvHKdsjEgXnGDEp0",
    discountCode: "HOLIDAY2024",
  },
};
```

## Fields

| Field                                                                                                                                                                                           | Type                                                                                                                                                                                            | Required                                                                                                                                                                                        | Description                                                                                                                                                                                     | Example                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                                                                                                                                                            | *string*                                                                                                                                                                                        | :heavy_check_mark:                                                                                                                                                                              | Unique identifier for the object.                                                                                                                                                               |                                                                                                                                                                                                 |
| `mode`                                                                                                                                                                                          | [components.EnvironmentMode](../../models/components/environmentmode.md)                                                                                                                        | :heavy_check_mark:                                                                                                                                                                              | String representing the environment.                                                                                                                                                            |                                                                                                                                                                                                 |
| `object`                                                                                                                                                                                        | *string*                                                                                                                                                                                        | :heavy_check_mark:                                                                                                                                                                              | String representing the object's type. Objects of the same type share the same value.                                                                                                           |                                                                                                                                                                                                 |
| `status`                                                                                                                                                                                        | [components.Status](../../models/components/status.md)                                                                                                                                          | :heavy_check_mark:                                                                                                                                                                              | Status of the checkout.                                                                                                                                                                         | completed                                                                                                                                                                                       |
| `requestId`                                                                                                                                                                                     | *string*                                                                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | Identify and track each checkout request.                                                                                                                                                       |                                                                                                                                                                                                 |
| `product`                                                                                                                                                                                       | *components.CheckoutEntityProduct*                                                                                                                                                              | :heavy_check_mark:                                                                                                                                                                              | The product associated with the checkout session.                                                                                                                                               |                                                                                                                                                                                                 |
| `units`                                                                                                                                                                                         | *number*                                                                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | The number of units for the of the product.                                                                                                                                                     |                                                                                                                                                                                                 |
| `customPrice`                                                                                                                                                                                   | *number*                                                                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | The per-unit price override (in cents, product currency) this checkout was created with. Only present when the checkout was created with a custom_price. One-time payment products only.        | 1500                                                                                                                                                                                            |
| `trialPeriodDays`                                                                                                                                                                               | *number*                                                                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | The free-trial length in days this checkout was created with, overriding the product's trial. Only present when the checkout was created with a trial_period_days.                              | 92                                                                                                                                                                                              |
| `order`                                                                                                                                                                                         | [components.OrderEntity](../../models/components/orderentity.md)                                                                                                                                | :heavy_minus_sign:                                                                                                                                                                              | The order associated with the checkout session.                                                                                                                                                 |                                                                                                                                                                                                 |
| `subscription`                                                                                                                                                                                  | *components.Subscription*                                                                                                                                                                       | :heavy_minus_sign:                                                                                                                                                                              | The subscription associated with the checkout session.                                                                                                                                          |                                                                                                                                                                                                 |
| `customer`                                                                                                                                                                                      | *components.CheckoutEntityCustomer*                                                                                                                                                             | :heavy_minus_sign:                                                                                                                                                                              | The customer associated with the checkout session.                                                                                                                                              |                                                                                                                                                                                                 |
| `customFields`                                                                                                                                                                                  | [components.CustomField](../../models/components/customfield.md)[]                                                                                                                              | :heavy_minus_sign:                                                                                                                                                                              | Additional information collected from your customer during the checkout process.                                                                                                                |                                                                                                                                                                                                 |
| `checkoutUrl`                                                                                                                                                                                   | *string*                                                                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | The URL to which the customer will be redirected to complete the payment.                                                                                                                       |                                                                                                                                                                                                 |
| `successUrl`                                                                                                                                                                                    | *string*                                                                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | The URL to which the user will be redirected after the checkout process is completed.                                                                                                           | https://example.com/return                                                                                                                                                                      |
| `licenseKeys`                                                                                                                                                                                   | [components.LicenseEntity](../../models/components/licenseentity.md)[]                                                                                                                          | :heavy_minus_sign:                                                                                                                                                                              | License keys issued for the order.                                                                                                                                                              |                                                                                                                                                                                                 |
| ~~`feature`~~                                                                                                                                                                                   | [components.Feature](../../models/components/feature.md)                                                                                                                                        | :heavy_minus_sign:                                                                                                                                                                              | : warning: ** DEPRECATED **: This will be removed in a future release, please migrate away from it as soon as possible.<br/><br/>DEPRECATED: Use `license_keys` instead. Features issued for the order. |                                                                                                                                                                                                 |
| `metadata`                                                                                                                                                                                      | Record<string, *any*>                                                                                                                                                                           | :heavy_minus_sign:                                                                                                                                                                              | Metadata for the checkout in the form of key-value pairs                                                                                                                                        | {<br/>"userId": "user_123",<br/>"visitCount": 42,<br/>"lastVisit": "2023-04-01"<br/>}                                                                                                           |
| `discount`                                                                                                                                                                                      | [components.CheckoutEntityDiscount](../../models/components/checkoutentitydiscount.md)                                                                                                          | :heavy_minus_sign:                                                                                                                                                                              | The discount applied to the checkout, if any.                                                                                                                                                   |                                                                                                                                                                                                 |