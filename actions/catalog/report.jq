(if .mode == "apply" then "Applied to" else "Checked against" end) as $verb
| "### CREEM catalog: \($verb | ascii_downcase) the \(.environment) store",
  "",
  "Create \(.summary.create) · Update \(.summary.update) · Unchanged \(.summary.unchanged) · Failed \(.summary.failed)",
  "",
  ( [ .items[] | select(.action != "unchanged" or .error != null) ] as $rows
    | if ($rows | length) == 0 then
        "The store already matches the file."
      else
        "| Item | Key | Result |",
        "| --- | --- | --- |",
        ( $rows[]
          | "| \(.kind) | `\(.key)` | \(
              if .error then "refused: \(.error.message | gsub("[|\n]"; " "))"
              elif .action == "update" then "update (\(.changes | join(", ")))"
              else .action end
            ) |" )
      end ),
  ( if .mode == "validate" then "", "Nothing was written." else empty end )
