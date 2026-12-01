# wine-sponsor-scout

A research agent for student wine clubs looking for wine sponsors. Give it a **region, varietal or theme** (e.g. *Willamette Valley*, *Saperavi*, *women-led wineries*). It returns **named people at wineries, US importers and distributors**, each with:
- an email you can use (**Published** on their site, or **Pattern-inferred** from the company's format);
- a short company background in which every fact links to its source;
- a tailored donation-pitch draft.

**It never sends email.** People review and send from their own inboxes.

Built for the MIT Sloan Wine Club's 2027 tasting. The event details and email wording live in a Google Sheet, not the code, so any club can reuse it.

```
Google Sheet (team UI)  ──"Wine Agent ▸ Run now"──►  agent server (this repo, Docker)
  Agent Inputs / Leads                                 search → read the org's own pages →
  Template / Event Facts  ◄──results every 5 min───    contacts + cited facts → email check → draft hook
  Senders / Log / Read Me                              models: MIT Parley and/or OpenRouter
```

## Three ways to use it

| You want to… | Do this | Time |
|---|---|---|
| Try it from your laptop | `python -m scout.cli "Willamette Valley" --kind Region` → `leads.csv` | 5 min |
| Give your whole team a Sheet menu | Host the server and install the Sheet script: **[SETUP.md](SETUP.md)** | ~30 min |
| Change or extend it with Claude Code or Codex | Open the repo and read **[AGENTS.md](AGENTS.md)** (both tools pick it up automatically) | — |

### Quick local try

```bash
git clone https://github.com/AlfredYWong/wine-sponsor-scout.git && cd wine-sponsor-scout
```

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

```bash
cp .env.example .env
```

Put at least one model key in `.env` (`PARLEY_API_KEY` or `OPENROUTER_API_KEY`), then run:

```bash
.venv/bin/python -m scout.cli "Willamette Valley" --kind Region --out leads.csv
```

Add `--known my_contacts.csv` to skip organisations you already have.

## Rules the agent follows

- **Cited facts only:** every fact cites a page it actually fetched, and uncited facts are dropped.
- **Real contacts only:** a contact is kept only if their name appears on the cited page.
- **Real websites only:** an organisation is kept only if its website appeared in real search results.
- **Producers and distributors only:** associations and articles are used to find organisations, but never become leads.
- **No LinkedIn**, and no mailbox pinging.
- **Nothing twice:** anything already in your tracker is skipped.

## Repo map

| Path | What |
|---|---|
| `scout/` | the agent: `server.py` (HTTP + jobs), `pipeline.py` (research), `llm.py` (models + $ cap), `web.py`, `emails.py`, `cli.py` |
| `apps_script/Code.gs` | the Google Sheets side: Wine Agent menu, tabs, templates, drafts |
| `bin/` | admin helpers for a Maritime host; keys are typed into hidden prompts |
| `tests/` | `python -m unittest discover -s tests` and `node tests/js/harness.js` (no network, no keys) |
| `Dockerfile` | plain Python 3.12 + tini; listens on `$PORT` |

No secrets or contact data ever go in this repo.

## License

MIT (see [LICENSE](LICENSE)). Fork it and build your own.
