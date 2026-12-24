---
"@creem_io/cli": patch
---

Show the API's message when a meter is refused. The meter endpoints nest their error (`{ "error": { "message": … } }`), and the CLI read only the top level, so `creem migrate` and other commands printed `validation_failed` with no reason.
