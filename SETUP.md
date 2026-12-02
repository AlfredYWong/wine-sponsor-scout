# SETUP

## New Sheet (or your own tracker)

1. Open the Google Sheet. If you have a tracker tab, name it **TRACKER** and give it these columns A–J: *Outreach Owner, Outreach Status, Region, Entity Name, Contact First Name, Contact Last Name, Entity Type, Relationship, Email, Notes*. Leads are checked against it for duplicates, and good leads copy straight across.
2. **Extensions ▸ Apps Script**. Replace `Code.gs` with this repo's `apps_script/Code.gs` and save.
3. Reload the Sheet. A **Wine Club** menu appears.
4. Run **Wine Club ▸ Set up / repair tabs** and click **Allow**. If Google says the app isn't verified: **Advanced ▸ Go to … ▸ Allow**. It's your own script.
5. On the **README** tab, edit **Event Facts** (date, time, venue, audience) and **Email Templates** (club name, pitch, signature).

**Signed in to several Google accounts?** The permission popup can open under the wrong account and silently fail. Approve instead from the script editor: select `onOpen` and click **Run ▸ Review permissions**, using the account that owns or edits the Sheet.

**Dates:** if you type a date into Event Facts, the script writes it out in words. To be safe, start the cell with an apostrophe (`'Thursday, March 4, 2027`) so Sheets keeps it as text.

## Coming from the earlier AI-agent version

Paste the new `Code.gs`, reload, and run **Wine Club ▸ Migrate from the old agent tabs (admin, once)**. It:
- creates README and Leads, keeping your edited template wording and event facts;
- copies Agent Inputs, Agent Log and Agent Leads into **Archive (old agent)** at the end;
- deletes the old agent tabs;
- clears the old connection settings and triggers.

You can then stop or delete your hosted agent.

## Using it

Share the Sheet with your officers. Everything they need is on the README tab: the search prompt, then paste, then drafts, then send from their own email and update the status.
