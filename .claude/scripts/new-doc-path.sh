#!/usr/bin/env bash
# Print the next doc path for a docs folder.
# Usage: new-doc-path.sh <analysis|plans|changelogs> "<short summary>"
# Output: docs/<folder>/{NNNNN}-{YYYY-MM-DD}-{kebab-slug}.md  (file is NOT created)
set -euo pipefail

folder="${1:-}"
summary="${2:-}"
case "$folder" in
  analysis|plans|changelogs) ;;
  *) echo "usage: $0 <analysis|plans|changelogs> \"<summary>\"" >&2; exit 1 ;;
esac
[ -n "$summary" ] || { echo "error: summary is required" >&2; exit 1; }

root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || (cd "$(dirname "$0")/../.." && pwd))"
dir="$root/docs/$folder"
mkdir -p "$dir"

last="$(ls "$dir" 2>/dev/null | grep -E '^[0-9]{5}-' | sed -E 's/^([0-9]{5}).*/\1/' | sort -n | tail -1 || true)"
next=$(printf '%05d' $(( 10#${last:-0} + 1 )))

slug="$(printf '%s' "$summary" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-60 | sed -E 's/-+$//')"
date="$(date +%Y-%m-%d)"

echo "docs/$folder/$next-$date-$slug.md"
