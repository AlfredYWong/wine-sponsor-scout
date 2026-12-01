# wine-sponsor-scout

Research agent for MIT Sloan Wine Club sponsor outreach (2027 C-f(x), Thursday March 4, 2027).
It finds wineries, US importers, distributors and regional associations, the right contacts and
their emails, writes a cited company background, and drafts a tailored pitch into the team's
Google Sheet. **It never sends email.** Officers review and send from their own inboxes.

```
Google Sheet ── menu "Wine Agent ▸ Run now" (apps_script/Code.gs)
     │  POST https://api.maritime.sh/api/agents/<id>/chat  {"message": "<json command>"}
     ▼
Maritime agent (this repo's Dockerfile, plain Python, runs on demand)
     scout/server.py   queue + job store in /data
     scout/pipeline.py search → read the org's own pages → contacts + cited facts → emails → hook
     scout/llm.py      Parley (MIT) for writing, OpenRouter free models for extraction, $ cap
     │
     ▲  the Sheet polls {"cmd":"results"} every 5 min while a job is open, appends rows to "Agent Leads",
        and fills the draft from the "Template", "Event Facts" and "Senders" tabs
```

Rules: facts must cite a page the agent fetched; a contact is kept only if their name is on the cited
page; an organisation is kept only if its website appeared in real search results; no LinkedIn;
no mailbox pinging; anything already in the tracker is skipped.

## Admin setup (once)

1. **Maritime agent** – created from this repo (`maritime create … --repo https://github.com/AlfredYWong/wine-sponsor-scout`).
   Set its secrets (values are encrypted):
   `maritime env set <agent> PARLEY_API_KEY=… OPENROUTER_API_KEY=… APP_SECRET=… PARLEY_CAP_USD=8 --reload`
2. **Sheet key** – `maritime keys create --name wine-sheet` (copy the `mk_…` value; it is shown once).
3. **Sheet script** – in the tracker: Extensions ▸ Apps Script, paste `apps_script/Code.gs`, save.
   Project Settings ▸ Script Properties: `MARITIME_KEY` (the mk_ key), `AGENT_ID` (agent id), `APP_SECRET` (same as above).
   Reload the sheet, then **Wine Agent ▸ Set up agent tabs** and **Wine Agent ▸ Test connection**.
4. Fill in the **Senders** tab (one row per officer) and the `[[ ]]` values on **Event Facts**.

Teammates then only need edit access to the sheet; see the **Agent Read Me** tab.

## Development

```bash
pip install -r requirements.txt
python -m unittest discover -s tests      # pipeline + server with a fake model and fake web
node tests/js/harness.js                   # the Sheet script against a fake spreadsheet
```

No secrets or contact data ever go in this repo: keys are Maritime env vars, data lives in the Sheet.
