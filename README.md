# wine-sponsor-scout

> **Start here:** [`prompts/Wine_Club_Sponsor_Outreach_Kit.md`](prompts/Wine_Club_Sponsor_Outreach_Kit.md). Upload it to a new Claude Project/Cowork or a ChatGPT Project and say "start". It holds the event facts, research rules and email templates, and walks the AI through finding contacts and drafting emails. No APIs or servers are involved.

A Google Sheets toolkit for student wine clubs that are looking for wine sponsors. There is no server, no API key and no cost.

1. **Search:** each officer pastes the **universal search prompt** ([prompts/search_prompt.md](prompts/search_prompt.md), also on the Sheet's README tab) into their own Claude or ChatGPT with web search on. They fill in a region, varietal or theme, and get back a table of **named people at wineries, US importers and distributors**, each with an email, a short personal hook and sources.
2. **Paste:** they paste that table into the Sheet's **Leads** tab.
3. **Draft and track:** the Sheet immediately drafts a tailored first email and a follow-up for every row, and flags anyone you already have. As statuses change, it tracks the conversation:
   - **Sent request** sets a follow-up date 7 days later, which turns orange when due;
   - **Log a reply** records each response in a running log.

**Nothing is ever sent automatically.** Officers copy the drafts into their own email.

Built for the MIT Sloan Wine Club's 2027 tasting. The event details and email wording live on the Sheet's README tab, so any club can reuse it.

## Set it up (10 minutes)

See **[SETUP.md](SETUP.md)**. In short: paste `apps_script/Code.gs` into your Sheet (Extensions ▸ Apps Script), reload, and run **Wine Club ▸ Set up / repair tabs**.

## Sheet layout

| Tab | What it is |
|---|---|
| **README** | How-to, the search prompt, **Event Facts** (date, venue…) and **Email Templates** (A new contact, C renewal, D follow-up, closing line, signature). All editable; drafts use them. |
| **Leads** | Columns 1–16 are exactly what the prompt returns, and columns 1–10 match a TRACKER tab (*Outreach Owner … Notes*). Columns 17–25 are filled by the Sheet: template, drafts, dates and conversation log. |
| **Archive (old agent)** | Only if you migrated from the earlier AI-agent version. |

Menu **Wine Club**: *Create drafts for new leads*, *Redraft selected rows*, *Log a reply on selected row*, *Set up / repair tabs*.

## Repo map

| Path | What |
|---|---|
| `apps_script/Code.gs` | the whole product: menu, paste trigger, drafting, duplicate flags, status tracking, README defaults |
| `prompts/search_prompt.md` | the universal search prompt (kept identical to the one in `Code.gs`; a test checks this) |
| `tests/js/harness.js` | runs `Code.gs` against a fake spreadsheet: `node tests/js/harness.js` |
| `scout/`, `apps_script/legacy/`, `bin/`, `Dockerfile` | **optional / legacy:** the earlier self-hosted research agent (`python -m scout.cli "Willamette Valley"` still works locally with a model key). Not needed for the Sheet. |

## License

MIT (see [LICENSE](LICENSE)). Fork it and build your own.
