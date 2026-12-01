#!/bin/bash
# One-time admin setup for the Wine Agent. Run it yourself in Terminal:
#   bash bin/admin-setup.sh
# Keys are typed into hidden prompts and go straight to Maritime's encrypted env vars.
# Nothing is printed or saved to disk. The Sheet connection code is put on your clipboard.
set -euo pipefail
AGENT="${AGENT:?Set AGENT to your Maritime agent name first, e.g.  AGENT=my-wine-agent bash $0}"

AGENT_ID=$(maritime status "$AGENT" --json | python3 -c 'import sys,json;d=json.load(sys.stdin);d=d.get("results",d.get("data",d)) if isinstance(d,dict) else d;print(d["id"])')
echo "Agent: $AGENT ($AGENT_ID)"
echo
read -rsp "Paste your MIT Parley API key, then Enter (or just Enter to skip): " PARLEY; echo
read -rsp "Paste your OpenRouter API key, then Enter (or just Enter to skip): " OPENROUTER; echo
if [ -z "$PARLEY$OPENROUTER" ]; then echo "Need at least one key. Nothing changed."; exit 1; fi

SECRET=$(openssl rand -hex 16)
ARGS=("APP_SECRET=$SECRET" "PARLEY_CAP_USD=${PARLEY_CAP_USD:-8}")
[ -n "$PARLEY" ] && ARGS+=("PARLEY_API_KEY=$PARLEY")
[ -n "$OPENROUTER" ] && ARGS+=("OPENROUTER_API_KEY=$OPENROUTER")
maritime env set "$AGENT" "${ARGS[@]}" --json >/dev/null
unset PARLEY OPENROUTER ARGS
echo "✓ keys stored on Maritime (encrypted)"

maritime restart "$AGENT" --json >/dev/null
echo "✓ agent restarting"

MK=$(maritime keys create --name "wine-sheet-$(date +%Y%m%d)" --scopes manage --json | python3 -c 'import sys,json;print(json.load(sys.stdin)["data"]["raw_key"])')
if [ -z "$MK" ]; then echo "Could not create the Sheet key. Run: maritime keys create --name wine-sheet"; exit 1; fi
echo "✓ Sheet key created"

printf '%s|%s|%s' "$AGENT_ID" "$MK" "$SECRET" | pbcopy
unset MK
echo
echo "Checking the agent (may take up to a minute while it boots)..."
for i in 1 2 3 4 5 6; do
  OUT=$(maritime chat "$AGENT" "{\"cmd\":\"ping\",\"secret\":\"$SECRET\"}" --json 2>/dev/null | python3 -c 'import sys,json;r=json.loads(json.load(sys.stdin)["response"]);print("models:", ", ".join(r.get("models",[])) or "NONE", "| Parley cap $%s" % r.get("parley_cap_usd")) if r.get("ok") else print("error:", r.get("error"))' 2>/dev/null) && break
  sleep 10
done
echo "${OUT:-agent did not answer yet; try Wine Agent ▸ Test connection in the Sheet in a minute}"
unset SECRET
echo
echo "DONE. The Sheet connection code is on your clipboard."
echo "In the tracker: Wine Agent ▸ Connect agent (admin, once) ▸ paste (Cmd+V) ▸ OK."
