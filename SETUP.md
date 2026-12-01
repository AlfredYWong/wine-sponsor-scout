# SETUP: your own Wine Agent, from scratch

Expect about 30 minutes. You'll end up with a Google Sheet your team uses through a **Wine Agent** menu, backed by your own server and your own model keys. Teammates then need only edit access to the Sheet.

## What you need

| | Why | Cost |
|---|---|---|
| A GitHub account | to fork this repo | free |
| A model key: **MIT Parley** (parley-docs.mit.edu) and/or **OpenRouter** (openrouter.ai) | the agent's AI | Parley: $10 student credit; OpenRouter free models: $0 |
| A host for one small Docker container: **Maritime** (maritime.sh), or Render / Fly.io / Railway / any VM | runs the research | free tiers exist |
| A Google Sheet (your team's tracker) | the team's interface | free |

## 1. Fork

Fork `AlfredYWong/wine-sponsor-scout` on GitHub, then clone your fork. If your host builds from a private repo, check that it can read it; Maritime could only read public repos when this was written.

## 2. Host the agent

### Option A: Maritime (the original setup)

```bash
npm i -g maritime-cli
```

```bash
maritime auth login
```

```bash
maritime create my-wine-agent --repo https://github.com/<you>/wine-sponsor-scout --branch main --port 8080
```

Then, from the repo folder, run the helper. It asks for your keys in hidden prompts, stores them encrypted on Maritime, creates a limited Sheet key and puts a **connection code** on your clipboard:

```bash
AGENT=my-wine-agent bash bin/admin-setup.sh
```

Things to know about Maritime:
- **Port:** it sets `PORT` itself (the app honours it).
- **Logs:** app output isn't shown in `maritime logs`; use `maritime exec <agent-id> --body-json '{"command":"…"}'` to look inside.
- **Redeploying:** `maritime deploy my-wine-agent --source github --repo … --branch main --wait`. A "build result unconfirmed" error is a platform glitch, so just retry.

### Option B: any other Docker host (Render, Fly.io, Railway, a VM)

1. Deploy the `Dockerfile` as a web service. The app listens on `$PORT` and answers `POST` on any path.
2. Set these as secret environment variables:
   - `PARLEY_API_KEY` and/or `OPENROUTER_API_KEY`
   - `APP_SECRET`: make one with `openssl rand -hex 16`
   - `REQUIRE_SECRET=1`: required, because a public URL means the secret is the only lock
   - `PARLEY_CAP_USD=8`
3. Give it a persistent disk mounted at `/data` if the host offers one; otherwise jobs are lost when the server restarts.
4. Your **connection code** is `https://<your-service-url>|<APP_SECRET>`.

## 3. Install the Sheet menu

1. In your tracker: **Extensions ▸ Apps Script**. Replace `Code.gs` with this repo's `apps_script/Code.gs` and save.
2. Reload the Sheet. A **Wine Agent** menu appears.
3. Run **Wine Agent ▸ Set up agent tabs** and click Allow. If Google says the app isn't verified: **Advanced ▸ Go to … ▸ Allow**; it's your own script.
4. Run **Wine Agent ▸ Connect agent** and paste the connection code from step 2.
5. Run **Wine Agent ▸ Test connection**. You want "Connected and working. Models OK: …".

If your organisation's Google settings block the script ("app blocked"), put the tabs in a Sheet on a personal or club Gmail account instead.

## 4. Make it yours

- **Event Facts** tab: your date, time, venue and audience size.
- **Template** tab: your club name and pitch. `{{placeholders}}` are filled in automatically; anything shown as `[[…]]` is for the sender to complete.
- **Senders** tab: one row per person who sends emails (name, role, program, email).
- **Agent Leads** columns A–J are laid out to match a tracker tab with these columns: *Outreach Owner, Outreach Status, Region, Entity Name, Contact First Name, Contact Last Name, Entity Type, Relationship, Email, Notes*. If your tracker differs, change `LEAD_HEADERS` / `LEAD_KEYS` in `Code.gs` (see AGENTS.md).
- Wording outside the Sheet: the event context the agent uses for its search prompts is `EVENT_CONTEXT` in `scout/pipeline.py`.

## 5. First run

On **Agent Inputs**: type `Willamette Valley`, Kind `Region`, tick **Run?**, then **Wine Agent ▸ Run now**. Leads arrive on **Agent Leads** in 5–15 minutes, and anything that went wrong shows on **Agent Log**. Share the Sheet; the **Agent Read Me** tab is your team's guide.

## Keys and safety

- Never paste keys into the Sheet, chat or the repo. Use `bin/set-model-key.sh` (hidden prompt) or your host's secret settings.
- The Sheet stores its connection details in Script Properties. Anyone who can edit the Sheet can see them, so share edit access only with your team.
- Parley spending stops at `PARLEY_CAP_USD`.
