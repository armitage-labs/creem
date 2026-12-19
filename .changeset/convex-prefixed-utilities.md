---
"@creem_io/convex": minor
---

**The stylesheet's utilities carry a `creem-` prefix.** `@creem_io/convex/styles` defined its utilities under generic names such as `dialog-content`, `button-filled`, `body-m` and `text-foreground-default`. Tailwind emits a utility for every matching class it finds in your source, so a class of your own with one of those names, such as a design system's `dialog-content`, got the widgets' rules on top of yours: a dialog took the widgets' width, padding and corners. The utilities are now `creem-dialog-content`, `creem-button-filled`, `creem-body-m`, `creem-text-foreground-default` and so on, and your classes keep only your styles.

The widgets look the same. Their default classes keep their names (`creem-base:dialog-content` and the others), so CSS that targets them still applies. The billing history, credits, product and trial-limit widgets render the prefixed utilities, such as `creem-body-s` for `body-s`.

**Breaking** if you use one of the utilities in your own markup, for example `class="button-filled"` to match the widgets' buttons, or target one in your CSS: add the `creem-` prefix (`creem-button-filled`). The theme tokens (`--et-*`) are unchanged.
