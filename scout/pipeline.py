"""Research pipeline: input row -> organisations -> pages -> contacts + emails -> cited background + hook.

Rules carried over from bounty-hunter:
- every fact cites a page we actually fetched; facts whose page id is unknown are dropped
- a contact is kept only if their name appears verbatim on the cited page
- an organisation is kept only if its website domain appeared in real search results
- precision over volume: no contact route and no cited reason -> no lead
"""
import re
from datetime import datetime, timezone
from . import config
from .emails import (extract_emails, domain_of, is_generic, infer_pattern, guess, match_published, has_mx, ascii_fold)
from .jsonx import last_json

ORG_TYPES = ["Vineyard", "Importer", "Distributor", "Association", "Retailer", "Other"]
CONTACT_TYPE = {"Vineyard": "Vineyard", "Importer": "Distributor", "Distributor": "Distributor",
                "Retailer": "Retailer", "Association": "Other", "Other": "Other"}
STOP = r"\b(the|winery|wines?|vineyards?|estates?|cellars?|inc|llc|ltd|co|company|imports?|importers?|selections|group|family|and)\b"

# Officers search by region, varietal or theme; results are producers, importers and distributors.
SEARCHES = {
    "Region": ["{q} wineries", "{q} wine producers estate", "{q} wine US importer", "{q} wine distributor Massachusetts",
               "{q} wine association member wineries"],
    "Varietal": ["{q} producers winery", "best {q} wineries", "{q} wine US importer", "{q} wine distributor Massachusetts New England"],
    "Theme": ["{q} winery", "{q} wine producers", "{q} wine importer USA", "{q} wine distributor Boston"],
}
LEAD_TYPES = ("Vineyard", "Importer", "Distributor")

EVENT_CONTEXT = ("The MIT Sloan Wine Club is seeking donated wine for its annual tasting on Thursday March 4, 2027 "
                 "(about 300 MIT students, MIT campus, Cambridge MA). Useful sponsors: wineries, US importers, "
                 "national and New England distributors, and regional trade associations or promotion boards.")


def norm_name(s):
    s = ascii_fold(s)
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    s = re.sub(STOP, " ", s)
    return re.sub(r"\s+", " ", s).strip()


def role_score(title):
    t = (title or "").lower()
    if re.search(r"northeast|new england|east coast|eastern|regional|boston|massachusetts", t): return 5
    if re.search(r"marketing|brand|communications|events?|pr\b|public relations", t): return 4
    if re.search(r"business development|commercial|sales|trade|export|national accounts|partnerships", t): return 3
    if re.search(r"president|ceo|owner|founder|director|general manager|partner|principal|proprietor|winemaker", t): return 2
    return 1


class Researcher:
    def __init__(self, llm, web, log):
        self.llm, self.web, self.log = llm, web, log

    # ---------- step 1: which organisations ----------
    def discover(self, inp):
        kind = inp.get("kind") if inp.get("kind") in SEARCHES else "Region"
        q = inp["query"].strip()
        results = []
        for pattern in SEARCHES[kind]:
            results += self.web.search(pattern.format(q=q), n=10)
        if not results:
            self.log("warn", f"'{q}': web search returned nothing")
            return []
        seen_domains = {domain_of(r["url"]) for r in results}
        listing = "\n".join(f"- {r['title']} | {r['url']} | {r['snippet'][:220]}" for r in results[:45])
        system = ("You pick sponsor targets for a student wine club. Use ONLY the search results given. "
                  "Return JSON: {\"orgs\": [{\"name\":..., \"type\": one of " + str(ORG_TYPES) + ", "
                  "\"website\": the organisation's own site URL copied from the results, \"why\": one sentence, "
                  "\"region\":..., \"wine_types\":...}]}. Return ONLY wine producers (type Vineyard), US importers "
                  "(Importer) and distributors/wholesalers (Distributor) that make or carry wine matching the request. "
                  "Use association member lists, articles and guides only to discover those organisations; never return "
                  "the association, publication, retailer or directory itself. Prefer organisations that can supply wine in "
                  "the US, especially in Massachusetts/New England, and mix producers with importers/distributors. "
                  "Exclude marketplaces (Wine-Searcher, Vivino, Total Wine), news sites and social media. "
                  f"At most {config.MAX_ORGS_PER_INPUT} organisations, best first.")
        user = f"{EVENT_CONTEXT}\n\nResearch request ({kind}): {q}\nNotes: {inp.get('notes','')}\n\nSearch results:\n{listing}"
        text, model = self.llm.chat("extract", system, user, max_tokens=2500)
        data = last_json(text) or {}
        suggested = (data.get("orgs") if isinstance(data, dict) else data) or []
        self.log("info", f"'{q}': {len(results)} search results; {model} suggested {len(suggested)} organisation(s)")
        if not suggested:
            self.log("warn", f"'{q}': model reply had no usable list (first 300 chars): {text[:300]!r}")
        orgs = []
        for o in suggested:
            if not isinstance(o, dict) or not o.get("name") or not o.get("website"):
                continue
            dom = domain_of(o["website"])
            if dom not in seen_domains:          # never trust a website the model made up
                self.log("info", f"dropped {o['name']}: site {dom} not in search results")
                continue
            o["domain"] = dom
            o["type"] = o.get("type") if o.get("type") in ORG_TYPES else "Other"
            if o["type"] not in LEAD_TYPES:
                self.log("info", f"dropped {o['name']}: {o['type'].lower()}, not a producer or distributor")
                continue
            orgs.append(o)
        return orgs[: config.MAX_ORGS_PER_INPUT]

    # ---------- step 2: read the organisation's own pages ----------
    def read_site(self, org):
        pages = []
        home = self.web.fetch(f"https://{org['domain']}") or self.web.fetch(f"https://www.{org['domain']}")
        if not home:
            return pages
        url, html, text = home
        pages.append({"url": url, "text": text, "emails": extract_emails(html)})
        urls = self.web.candidate_links(html, url)
        for r in self.web.search(f"site:{org['domain']} team OR staff OR contact OR trade", n=5):
            if domain_of(r["url"]) == org["domain"] and r["url"] not in urls:
                urls.append(r["url"])
        for u in urls[: config.MAX_PAGES_PER_ORG - 1]:
            got = self.web.fetch(u)
            if got:
                pages.append({"url": got[0], "text": got[2], "emails": extract_emails(got[1])})
        return pages

    # ---------- step 3: contacts + cited facts ----------
    def extract(self, org, pages):
        blob = "\n\n".join(f"[P{i+1}] {p['url']}\nEmails on page: {', '.join(p['emails']) or 'none'}\n{p['text'][:5000]}"
                           for i, p in enumerate(pages))
        system = ("Extract facts about one organisation from the numbered pages. Use ONLY these pages. Return JSON: "
                  "{\"facts\": [{\"fact\": short factual sentence, \"page\": \"P#\"}] (max 4: what they make or carry, "
                  "size/history, US or Boston/New England presence, events or sponsorships), "
                  "\"contacts\": [{\"first_name\", \"last_name\", \"title\", \"email\" (only if shown on that page, else \"\"), \"page\": \"P#\"}] "
                  "(real named people only; prefer Northeast/New England sales, marketing/brand, business development/commercial, then leadership), "
                  "\"region\": wine region(s), \"wine_types\": main wines or portfolio focus}. Do not guess.")
        text, model = self.llm.chat("extract", system, f"Organisation: {org['name']} ({org['domain']})\n\n{blob}", max_tokens=1500)
        data = last_json(text) or {}
        if not isinstance(data, dict):
            data = {}
        ids = {f"P{i+1}": p for i, p in enumerate(pages)}
        facts = [{"fact": f["fact"].strip(), "url": ids[f["page"]]["url"]}
                 for f in data.get("facts") or [] if isinstance(f, dict) and f.get("fact") and f.get("page") in ids]
        contacts = []
        for c in data.get("contacts") or []:
            if not isinstance(c, dict) or c.get("page") not in ids:
                continue
            first, last = (c.get("first_name") or "").strip(), (c.get("last_name") or "").strip()
            page = ids[c["page"]]
            hay = ascii_fold(page["text"])
            if not first or ascii_fold(first) not in hay or (last and ascii_fold(last) not in hay):
                self.log("info", f"dropped contact {first} {last} at {org['name']}: name not on cited page")
                continue
            email = (c.get("email") or "").strip().lower()
            if email and email not in page["emails"]:
                email = ""  # model said it was on the page but it is not
            contacts.append({"first_name": first, "last_name": last, "title": (c.get("title") or "").strip(),
                             "email": email, "url": page["url"]})
        contacts.sort(key=lambda c: -role_score(c["title"]))
        return facts, contacts[: config.MAX_CONTACTS_PER_ORG], data.get("region") or org.get("region") or "", \
            data.get("wine_types") or org.get("wine_types") or ""

    # ---------- step 4: email for each contact ----------
    @staticmethod
    def resolve_emails(org, contacts, pages):
        all_emails = sorted({e for p in pages for e in p["emails"]})
        email_page = {e: p["url"] for p in pages for e in p["emails"]}
        known = []
        for c in contacts:
            e = c["email"] or match_published(c["first_name"], c["last_name"], all_emails)
            if e:
                c["email"], c["email_confidence"], c["email_source"] = e, "Published", email_page.get(e, c["url"])
                known.append((c["first_name"], c["last_name"], e))
        org_personal = [e for e in all_emails if domain_of(e) == org["domain"] and not is_generic(e)]
        pattern = infer_pattern(known)
        generic = next((e for e in all_emails if is_generic(e) and domain_of(e) == org["domain"]), None) \
            or next((e for e in all_emails if is_generic(e)), None)
        for c in contacts:
            if c.get("email_confidence"):
                continue
            g = guess(c["first_name"], c["last_name"], org["domain"], pattern) if pattern else None
            if g and has_mx(org["domain"]):
                c["email"], c["email_confidence"] = g, "Pattern-inferred"
                c["email_source"] = f"pattern {pattern} from {len(known)} published address(es)"
            elif generic:
                c["email"], c["email_confidence"], c["email_source"] = generic, "Generic inbox", email_page.get(generic, "")
            else:
                c["email"], c["email_confidence"], c["email_source"] = "", "Unknown", ""
        return generic, email_page.get(generic, "") if generic else "", org_personal

    # ---------- step 5: tailored hook ----------
    def hook(self, inp, org, facts):
        if not facts:
            return {"personal_hook": "[[add one line about why this producer fits]]", "wine_or_brand": org["name"],
                    "portfolio_suggestion": "", "why": org.get("why", "")}
        system = ("Write for a student wine club's sponsorship email. Use ONLY the cited facts given; never invent "
                  "experiences, sales figures, awards or claims. Return JSON: {\"personal_hook\": 1-2 sentences "
                  "addressed to the recipient that show we know their wines (specific wine, region or fact), "
                  "\"wine_or_brand\": the wine or brand name to feature (short), \"portfolio_suggestion\": one wine "
                  "or line from the facts we could feature, or \"\", \"why\": one sentence on why they fit our event}. "
                  "Warm, specific, no flattery without a fact, no tax claims.")
        fact_list = "\n".join(f"- {f['fact']} ({f['url']})" for f in facts)
        user = (f"{EVENT_CONTEXT}\nRequested by officer for: {inp['query']}\nOrganisation: {org['name']} "
                f"({org['type']})\nFacts:\n{fact_list}")
        try:
            text, model = self.llm.chat("write", system, user, max_tokens=600)
            data = last_json(text)
            if isinstance(data, dict) and data.get("personal_hook"):
                data["model"] = model
                return data
        except RuntimeError as e:
            self.log("warn", f"hook for {org['name']}: {e}")
        return {"personal_hook": "[[add one line about why this producer fits]]", "wine_or_brand": org["name"],
                "portfolio_suggestion": "", "why": org.get("why", "")}

    # ---------- one input row ----------
    def run_input(self, inp, known, warm, declined):
        q = inp["query"]
        self.log("info", f"researching '{q}' ({inp.get('kind') or 'Region'})")
        orgs = self.discover(inp)
        self.log("info", f"'{q}': {len(orgs)} organisation(s): " + ", ".join(o["name"] for o in orgs))
        for org in orgs:
            nn = norm_name(org["name"])
            if nn in known["names"] or org["domain"] in known["domains"]:
                self.log("info", f"skipped {org['name']}: already in the tracker")
                continue
            pages = self.read_site(org)
            if not pages:
                self.log("warn", f"skipped {org['name']}: site {org['domain']} could not be read")
                continue
            facts, contacts, region, wine_types = self.extract(org, pages)
            self.resolve_emails(org, contacts, pages)
            # only named people with an address we can stand behind
            contacts = [c for c in contacts if c["first_name"] and c["last_name"]
                        and c["email_confidence"] in ("Published", "Pattern-inferred")
                        and c["email"] not in known["emails"]]
            if not contacts:
                self.log("info", f"skipped {org['name']}: no named person with a usable email")
                continue
            h = self.hook(inp, org, facts)
            if nn in declined:
                version = "Officer decision"
            elif nn in warm:
                version = "C"
            else:
                version = "A"
            background = " ".join(f"{f['fact']} [{i+1}]" for i, f in enumerate(facts))
            sources = [f"[{i+1}] {f['url']}" for i, f in enumerate(facts)]
            for c in contacts:
                yield {
                    "input_row": inp.get("row"), "officer": inp.get("officer", ""),
                    "sponsor_name": org["name"], "org_type": org["type"], "contact_type": CONTACT_TYPE[org["type"]],
                    "first_name": c["first_name"], "last_name": c["last_name"], "title": c["title"],
                    "email": c["email"], "email_confidence": c["email_confidence"], "email_source": c["email_source"],
                    "region": region, "wine_types": wine_types, "website": f"https://{org['domain']}",
                    "background": background, "why": h.get("why") or org.get("why", ""),
                    "template_version": version, "personal_hook": h.get("personal_hook", ""),
                    "wine_or_brand": h.get("wine_or_brand") or org["name"],
                    "portfolio_suggestion": h.get("portfolio_suggestion", ""),
                    "sources": "\n".join(sources + ([f"contact: {c['url']}"] if c.get("url") else [])),
                    "notes": "",
                    "run_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                }
                known["emails"].add(c["email"])
            known["names"].add(nn)
            known["domains"].add(org["domain"])
