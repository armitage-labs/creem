---
"@creem_io/cli": patch
---

`creem migrate gumroad`: a run that changes a product's billing period no longer leaves the product off a repeating Creem discount. The period change takes the product off the discount first; the discount's update in the same run now puts it back, as the other migrators do. Before, it took a second run.
