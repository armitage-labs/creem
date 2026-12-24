#!/usr/bin/env bash
# Runs `creem catalog validate` or `creem catalog apply`, writes the result to
# the job summary, and for a validate on a pull request posts it as one comment.
set -uo pipefail

case "$CATALOG_MODE" in
validate | apply) ;;
*)
	echo "::error::mode must be validate or apply, not '$CATALOG_MODE'."
	exit 2
	;;
esac

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
report="$work/report.json"
errors="$work/error.txt"
body="$work/comment.md"
marker="<!-- creem-catalog:${CATALOG_FILE:-default} -->"

if [ -n "${CATALOG_COMMAND:-}" ]; then
	read -r -a cli <<<"$CATALOG_COMMAND"
else
	cli=(npx --yes "@creem_io/cli@${CATALOG_CLI_VERSION:-latest}")
fi
args=(catalog "$CATALOG_MODE" --json)
[ "$CATALOG_MODE" = "apply" ] && args+=(--yes)
[ -n "${CATALOG_FILE:-}" ] && args+=(--file "$CATALOG_FILE")

"${cli[@]}" "${args[@]}" >"$report" 2>"$errors"
code=$?

{
	echo "$marker"
	if jq -e '.summary' "$report" >/dev/null 2>&1; then
		jq -r -f "$here/report.jq" "$report"
	else
		echo "### CREEM catalog: $CATALOG_MODE failed"
		echo
		message="$(jq -r '.error.message // empty' "$errors" 2>/dev/null)"
		echo '```'
		if [ -n "$message" ]; then echo "$message"; else cat "$errors"; fi
		echo '```'
	fi
} >"$body"

cat "$body" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"

{
	echo "exit-code=$code"
	for field in create update unchanged failed; do
		value="$(jq -r ".summary.$field // 0" "$report" 2>/dev/null)"
		echo "$field=${value:-0}"
	done
} >>"${GITHUB_OUTPUT:-/dev/null}"

if [ "$CATALOG_MODE" = "validate" ] && [ "${CATALOG_COMMENT:-true}" = "true" ] && [ -n "${PR_NUMBER:-}" ]; then
	comments="repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments"
	existing="$(gh api "$comments" --paginate --jq ".[] | select(.body | startswith(\"$marker\")) | .id" 2>/dev/null | head -n 1)"
	if [ -n "$existing" ]; then
		gh api --method PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$existing" -F body=@"$body" >/dev/null ||
			echo "::warning::The comment could not be updated. The result is in the job summary."
	else
		gh api --method POST "$comments" -F body=@"$body" >/dev/null ||
			echo "::warning::The comment could not be posted. The job needs 'pull-requests: write'. The result is in the job summary."
	fi
fi

case "$code" in
0) ;;
2) echo "::error::The catalog file is not valid, or the command could not start. Nothing was sent." ;;
6) echo "::error::At least one entry failed to write. The others were written. Run the job again to finish." ;;
8) echo "::error::CREEM refused at least one entry. Nothing was written." ;;
*) echo "::error::creem catalog $CATALOG_MODE exited with $code." ;;
esac
exit "$code"
