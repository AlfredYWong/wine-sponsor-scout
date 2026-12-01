# AGENTS.md: notes for coding agents (Claude Code, Codex, …) working on this repo

Read README.md (what it is) and SETUP.md (how a person deploys it) first. This file covers how to change it safely.

## What this is

A sponsor-research agent for a student wine club. Input: a **Region, Varietal or Theme**. Output: **named people at wineries, US importers or distributors** with a Published or Pattern-inferred email, a cited background and a pitch hook. A Google Sheet is the UI (`apps_script/Code.gs`); a small Python server does the research (`scout/`). **It never sends email.** Keep it that way.

## Hard rules

1. **Never send email or add any code that can.** Drafts only.
2. **Never handle secrets.** Don't ask the user to paste keys into chat; don't write keys to files, commits, logs or command lines you echo. The user types keys into `bin/set-model-key.sh` / `bin/admin-setup.sh` (hidden prompts) or the host's secret settings. If a key gets exposed, tell the user to rotate it.
3. **Precision over volume** (product decision): every fact cites a fetched page; a contact's name must appear on the cited page; an organisation's domain must appear in real search results; leads need a named person plus a `Published` or `Pattern-inferred` email; associations, publications and retailers are never leads; nothing already in the tracker is returned. Don't loosen these without the user's OK.
4. **No LinkedIn, no SMTP mailbox probing.** `web.py` blocks social sites; `emails.py` only checks MX records.
5. **The Sheet script only writes to its own tabs** (`AGENT_TABS`). Never edit the team's TRACKER or other tabs from code.
6. **Tests must not depend on the network or the real clock.**

## Layout

```
scout/server.py    POST any path, body {"message": "<json command>"} → {"response": "<json>"}
                   commands: ping {check}, run {job}, results {job_id, lead_cursor, log_cursor}
                   jobs persist in $DATA_DIR/jobs/<id>.json; one worker thread; resumes after restart (epoch++)
scout/pipeline.py  Researcher.discover → read_site → extract → resolve_emails → hook; run_input yields lead dicts
scout/llm.py       OpenAI-compatible HTTP; role "extract" tries openrouter→parley, "write" parley→openrouter;
                   Parley cost from x-parley-v1-cost header, capped by PARLEY_CAP_USD; content_filter falls through
scout/web.py       ddgs search rotating free engines (datacentre IPs get refused by some); httpx fetch; link picking
scout/emails.py    extraction, generic-inbox list, pattern inference, MX check
scout/cli.py       local runner → CSV
apps_script/Code.gs  menu, tabs, polling trigger (every 5 min while a job is open), draft rendering, defaults
```

The lead dict keys (from `pipeline.run_input`) are the contract between the agent and the Sheet. `LEAD_KEYS` in `Code.gs` maps them to columns. Change both together.

## Run the tests

```bash
python -m unittest discover -s tests
```

```bash
node tests/js/harness.js
```

The Node harness runs `Code.gs` against an in-memory fake of the Sheets API (only the calls the script uses). If you call a new Apps Script API, add it to the fake.

## Deploying changes

- **Server:** push to the branch the host builds from, then redeploy (see SETUP.md). On Maritime: `maritime deploy <agent> --source github --repo … --branch main --wait`.
- **Sheet:** the script lives *inside* the Sheet. After changing `Code.gs`, paste it into Extensions ▸ Apps Script and save, then run **Set up agent tabs** (refreshes headers and dropdowns; keeps data). Run **Reset Template, Event Facts + Read Me** only after confirming nobody has edited those tabs, because it overwrites them.

## Known gotchas

- **Maritime:**
  - it sets `PORT` (e.g. 18789); bind to `$PORT`;
  - it polls `GET /schedules` and `GET /maritime/turns`, so answer all GETs with 200;
  - stdout isn't in `maritime logs`, so read `/data` via `maritime exec <id> --body-json '{"command":"…"}'`, passing scripts base64-encoded;
  - `maritime keys create --json` returns `key_prefix` *and* `raw_key`: use `data.raw_key`;
  - only the `manage` or `deploy` scopes can call `/chat`.
- **Google Sheets automation:** `type` into a cell only works after double-clicking it; pick dropdown values from the opened list.
- **Model output:** may include prose or `<think>` blocks; always parse with `jsonx.last_json`. Log raw replies when parsing yields nothing.

## Open issue (as of 2026-12-01)

A Region run ("Willamette Valley") returned 0 organisations: the discover step's model reply parsed to nothing. `discover` now logs the raw reply's first 300 characters and uses `max_tokens=2500`; reproduce with `python -m scout.cli "Willamette Valley" --kind Region` and fix from what the log shows.
