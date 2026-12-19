#!/bin/sh
# Runs every check on the extension and the relay, one line per check.
#
#   sh checks/run-all.sh          everything that stays on this computer
#   sh checks/run-all.sh --live   also the checks that call the deployed relay
#
# Needs Node 23 or later, Python 3, and Google Chrome in /Applications (macOS).
# FACEIT is never contacted: its match room and its answers are stand-ins.
# Pictures and each check's full output land in checks/output/.
here="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$here")"
out="$here/output"
mkdir -p "$out"
failed=0

check() { # check <name> <command...>
  name="$1"; shift
  if "$@" > "$out/$name.txt" 2>&1; then verdict="ok  "; else verdict="FAIL"; failed=$((failed + 1)); fi
  echo "$verdict $name: $(grep -v '^[[:space:]]*$' "$out/$name.txt" | tail -1)"
}
address_of() { node -e 'console.log(require("node:url").pathToFileURL(process.argv[1]).href)' "$1"; }

check behaviour                node "$here/simulate.js" "$root/extension"
check relay-code               node "$here/relay_check.mjs" "$root/relay"
check popup-and-background     node "$here/real_chrome_check.mjs" "$root/extension"
check note-button-looks        node "$here/check_hover.mjs" "$root/extension"
check party-in-three-browsers  node "$here/party_e2e.mjs" "$root/extension" "$root/relay"
check preview-page-built       python3 "$here/build_next_version_preview.py" "$root/extension" "$out/next-version"
check preview-page             node "$here/next_version_check.mjs" "$(address_of "$out/next-version/en/cs2/room/1-preview-0001/index.html")" "$out/next-version-check" "$root/extension"
check full-note-bench-built    python3 "$here/build_matchroom_live.py" "$root/extension" "$out/matchroom-live"
check full-note-bench          node "$here/matchroom_live_check.mjs" "$(address_of "$out/matchroom-live/en/cs2/room/1-preview-0001/index.html")" "$out/matchroom-live-check"

if [ "$1" = "--live" ]; then
  relay="$(sed -n "s/^const PARTY_RELAY_URL = '\(.*\)';$/\1/p" "$root/extension/shared/relay-address.js")"
  check live-relay                    node "$here/relay_live_check.mjs" "$relay"
  check live-party-in-three-browsers  node "$here/party_live_e2e.mjs" "$root/extension"
fi

if [ "$failed" -eq 0 ]; then echo "all passed"; else echo "$failed FAILED (full output in $out)"; fi
exit "$failed"
