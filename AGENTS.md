# AGENTS.md: notes for coding agents (Claude Code, Codex, …)

Read README.md and SETUP.md first.

## What this is (v2, since 2026-12-02)

A Google Sheets toolkit. **Officers do the research themselves** with their own Claude/ChatGPT using `prompts/search_prompt.md`, and paste the resulting rows into the **Leads** tab. `apps_script/Code.gs` then drafts emails, flags duplicates and tracks status. There is no server, no model API and no keys in v2.

`scout/`, `bin/`, `Dockerfile` and `apps_script/legacy/` are the **retired v1** self-hosted research agent. Leave them alone unless asked; they're kept for reference and local experiments (`python -m scout.cli`).

## Hard rules

1. **Never send email** or add code that can. Drafts only.
2. **Only write to the agent's own tabs** (README, Leads, Archive). Read TRACKER for duplicates; never write to it or any other team tab.
3. **Keep the paste contract:** the prompt's 16 output columns must equal `PASTE_HEADERS`, and `PASTE_HEADERS[0..9]` must equal TRACKER's A–J. If you change one, change the prompt in **both** `prompts/search_prompt.md` and `SEARCH_PROMPT` in `Code.gs`. The harness checks they're identical.
4. **The prompt forbids invented people, emails or facts** and requires source URLs. Don't weaken that.
5. **No personal data** in the repo (names, emails, sheet IDs). Defaults use `[[placeholders]]`.
6. **Tests:** `node tests/js/harness.js` must pass (no network, no clock dependence beyond "today").

## How Code.gs works

- `onEdit(e)` (simple trigger) fires on typing and pasting in **Leads**:
  - edits touching columns 1–16 → `draftRows_` (only rows with an Entity Name and no draft yet);
  - edits touching *Outreach Status* → `trackStatus_`: Sent request sets Date Sent and Next Follow-up (+7 days); In conversation sets Last Reply; Confirmed or Rejected clears the follow-up.
- `readmeContext_` parses the README tab by section markers in column A (`EVENT FACTS`, `EMAIL TEMPLATES`), skipping each header row. Facts become `{{placeholders}}`; template rows are `Version | Use for | Subject | Body`, plus `CTA` and `SIGNATURE`.
- `render_` fills `{{…}}`. Missing person-specific values become readable `[[…]]` for the sender to fill.
- Menu: draftNewLeads, redraftSelected, logReply, setupTabs (idempotent; also tidies the Archive), migrateFromV1 (one-time).

## Deploying a change to a live Sheet

Paste `Code.gs` into Extensions ▸ Apps Script and save. Saving sometimes hangs on "Saving…": reload and check the saved text before assuming it worked. Then reload the Sheet. Run **Set up / repair tabs** if headers or validations changed.

## Gotchas

- **Dates:** Sheets turns typed dates into Date values; `asText_` writes them back in words, and README facts are written as plain text (`@`).
- **Google accounts:** with several accounts signed in, the in-Sheet permission prompt can fail. Authorise from the editor (Run ▸ Review permissions).
- **Automation:** typing into a Sheets cell via browser automation works after selecting it through the Name Box; Apps Script's editor is Monaco (`window.monaco`).
