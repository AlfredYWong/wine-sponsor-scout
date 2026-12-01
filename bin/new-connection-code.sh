#!/bin/bash
# Make a fresh Sheet connection code (new shared secret + new Sheet key) and put it on the clipboard.
# Prints nothing secret. Use when the code was lost or needs rotating; then revoke the old key.
set -euo pipefail
AGENT="${AGENT:?Set AGENT to your Maritime agent name first, e.g.  AGENT=my-wine-agent bash $0}"
AGENT_ID=$(maritime status "$AGENT" --json | python3 -c 'import sys,json;d=json.load(sys.stdin);d=d.get("results",d.get("data",d)) if isinstance(d,dict) else d;print(d["id"])')
SECRET=$(openssl rand -hex 16)
maritime env set "$AGENT" "APP_SECRET=$SECRET" --json >/dev/null
maritime restart "$AGENT" --json >/dev/null
MK=$(maritime keys create --name "wine-sheet-$(date +%Y%m%d-%H%M)" --scopes manage --json | python3 -c 'import sys,json;print(json.load(sys.stdin)["data"]["raw_key"])')
[ -n "$MK" ] || { echo "could not create key"; exit 1; }
printf '%s|%s|%s' "$AGENT_ID" "$MK" "$SECRET" | pbcopy
for i in 1 2 3 4 5 6; do
  OK=$(maritime chat "$AGENT" "{\"cmd\":\"ping\",\"secret\":\"$SECRET\"}" --json 2>/dev/null | python3 -c 'import sys,json;r=json.loads(json.load(sys.stdin)["response"]);print("agent ok, models:", ", ".join(r.get("models",[])))' 2>/dev/null) && break
  sleep 10
done
unset MK SECRET
echo "${OK:-agent not answering yet}"
echo "New connection code is on the clipboard."
