# Universal search prompt

Copy everything inside the box into Claude or ChatGPT, with web search turned on. Replace the `[BRACKETED]` parts first. Then copy the code block it returns and paste it into the **Leads** tab: click column A of the first empty row and press Cmd+V (Ctrl+V on Windows).

```text
You are helping the MIT Sloan Wine Club find wine sponsors for our annual tasting on Thursday, March 4, 2027 (about 300 MIT students, Cambridge, MA). Sponsors donate wine in increments of six bottles per varietal.

FIND: [NUMBER, e.g. 10] specific people to email at wine producers, US importers or distributors connected to: [REGION, VARIETAL OR THEME, e.g. "Willamette Valley Pinot Noir"].
Prefer Northeast or New England sales managers, then marketing or brand managers, then business development, then owners or leadership. Prefer companies that already sell in Massachusetts.
Skip these organisations, which we have already contacted: [OPTIONAL: paste names, or write "none"]

RULES
- Use real web search. Include a person only if you found their name and role on a real web page, and give that page's URL.
- Email: use an address published on a web page ("Published"). If the company's email format is clear from other published addresses, you may build one ("Guessed"). If neither applies, skip the person.
- Never invent people, emails or facts. Fewer good rows are better than many weak ones.
- The company must be a producer, importer or distributor: never an association, publication, retailer or directory.

OUTPUT: only one code block of tab-separated rows, one row per person, with NO header row and exactly these 16 columns in this order. If a field is unknown, leave it empty but keep its tab.
1 Outreach Owner: [YOUR NAME]
2 Outreach Status: No request sent
3 Region: the wine region
4 Entity Name: the company
5 Contact First Name
6 Contact Last Name
7 Entity Type: Winery, Importer or Distributor
8 Relationship: New lead
9 Email
10 Notes: leave empty
11 Contact Title
12 Email Confidence: Published or Guessed
13 Website: the company homepage URL
14 Wine / Brand to feature: one specific wine or brand of theirs
15 Personal Hook: 1–2 factual sentences addressed to the recipient that show we know their wines (from your sources; no flattery, no invented experiences)
16 Sources: the URL(s) where you found the person and the facts, separated by spaces
```
