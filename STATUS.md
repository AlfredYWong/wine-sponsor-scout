# STATUS — resume here

_Last updated 2026-12-01 ~03:00 UTC (2026-11-30 evening, Boston)._

## Live and working
- **Agent** on Maritime: `wine-scout-spike`, id `0c5d031b-1d0d-4fdd-b5e4-ff2c0b3d0a53`, deployed from `main` (commit ed2a4f7 or later; scout/ code unchanged since). On demand only: no cron triggers.
- **Env vars** on the agent: `PARLEY_API_KEY` (fresh key, verified working 2026-12-01), `APP_SECRET`, `PARLEY_CAP_USD=8`. No OpenRouter key.
- **Sheet**: tracker `1xqGtij7…` has the Wine Agent menu. Bound Apps Script project `1Jm1HbOCxv3jJK0UoGeIx1nw_2pC7_-4N96h112UuqrkoC4cyZ4yD-FBI`, holding `apps_script/Code.gs` @ e0d7059 (sha256 prefix 077c40d2b84d9200). Script Properties are set (connected; Test connection said "Connected and working. Models OK: parley").
- **Agent tabs**: Agent Inputs, Agent Leads (cols A–J = TRACKER), Template (A, C, D, CTA, SIGNATURE), Event Facts, Senders (empty on purpose), Agent Log, Agent Read Me (short guide plus generic templates).
- **Design** (Alfred, 2026-11-30): inputs are Region / Varietal / Theme only; leads are named people at producers, importers or distributors with Published or Pattern-inferred email; no deadlines or logistics in the pitch; generic `[[placeholders]]` for senders.

## OPEN — first thing to fix
**Willamette Valley (Region) job `77b48528a7` returned 0 organisations.** Log: `researching…` → `0 organisation(s)` → done. No "search returned nothing" warning and no "dropped …" lines, so the **discover step's model output parsed to no orgs**. Likely causes:
- Parley's reply isn't valid JSON, or is wrapped in a way `last_json` misses;
- or it returns `{"orgs": []}` because the prompt is too restrictive;
- or `max_tokens=1200` truncates the JSON.

Debug: `maritime exec` a script that runs `Researcher.discover({"query":"Willamette Valley","kind":"Region"})` with a logging LLM wrapper and prints the raw model text. Then fix, add a test, push, redeploy, and re-run from the Sheet (row 2 of Agent Inputs is already Willamette Valley / Region; re-tick Run?).

Also: the `discover` log line should record the model's raw reply length and the number of orgs before filtering, so this is visible next time.

## Other to-dos
- (Optional) OpenRouter key as a free backup: `bash bin/set-model-key.sh openrouter`.
- Safer Sheet auth: the Sheet holds a Maritime `manage`-scoped key. Consider `--public` agent + APP_SECRET only.
- Officers add their rows on Senders. Alfred to share the sheet and Read Me with the team after the first good run.
- The old Terminal tab "Wine Agent setup" (c2) has user typing; close it manually.

## Handy commands
- Redeploy: `maritime deploy wine-scout-spike --source github --repo https://github.com/AlfredYWong/wine-sponsor-scout --branch main --wait` (a "source build result unconfirmed" failure is a Maritime glitch; retry).
- Read a job: `maritime exec <agent id> --body-json '{"command":"…"}'` (pass scripts base64-encoded); jobs live in `/data/jobs/<id>.json`.
- New Sheet connection code: `bash bin/new-connection-code.sh`, then Wine Agent ▸ Connect agent and paste. Revoke the old key with `maritime keys list` / `revoke`.
- Update the Sheet script: open the Apps Script project, replace Code.gs with the raw file at the commit, check the sha, save; then the menu's reset/setup items.
