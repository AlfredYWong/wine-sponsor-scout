#!/bin/bash
# Replace the agent's Parley (or OpenRouter) key. Nothing is shown on screen or saved to disk.
#   bash bin/set-model-key.sh            -> Parley
#   bash bin/set-model-key.sh openrouter -> OpenRouter
set -euo pipefail
AGENT="${AGENT:?Set AGENT to your Maritime agent name first, e.g.  AGENT=my-wine-agent bash $0}"
case "${1:-parley}" in
  parley) VAR=PARLEY_API_KEY; LABEL="MIT Parley" ;;
  openrouter) VAR=OPENROUTER_API_KEY; LABEL="OpenRouter" ;;
  *) echo "usage: $0 [parley|openrouter]"; exit 1 ;;
esac
stty -echo; trap 'stty echo' EXIT
printf "Paste your %s API key once, then press Enter (nothing will show): " "$LABEL"
IFS= read -r KEY; echo
while IFS= read -r -t 1 _; do :; done          # throw away any accidental extra paste
stty echo
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
[ -n "$KEY" ] || { echo "No key entered. Nothing changed."; exit 1; }
maritime env set "$AGENT" "$VAR=$KEY" --json >/dev/null; unset KEY
echo "✓ stored on Maritime (encrypted). Restarting the agent..."
maritime restart "$AGENT" --json >/dev/null
echo "✓ done. In the Sheet, run Wine Agent ▸ Test connection to confirm the key works."
