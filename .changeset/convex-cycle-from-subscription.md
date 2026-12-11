---
"@creem_io/convex": minor
---

**The cards start on the current subscription's cycle.** A `Subscription.Root` without a `defaultCycle` now starts on the billing cycle of the customer's current subscription to one of its plans, so a yearly subscriber opens on the yearly cycle with their plan's card marked current; before, every root started on `every-month`. Without a subscription, or when the visible plans don't offer its cycle, the cards still start on `every-month`. The subscription loads after the first render, so the cycle switches when it arrives, but only until the customer picks a cycle: their pick stays. The order is the controlled `cycle`, then the customer's pick, then `defaultCycle` (the root's, then the provider's), then the subscription's cycle, then `every-month`. An explicit `defaultCycle` still wins over the subscription.

`createCreemReact` and `createCreemSvelte` no longer fill in `defaultCycle: "every-month"` when you don't pass one: spread onto the provider, that value counted as an explicit default and kept the cards off the subscription's cycle. `binding.defaultCycle` is now `RecurringCycle | undefined`. Remove `defaultCycle: "every-month"` from your binding to get the new start, or keep it to always start on the monthly cycle.
