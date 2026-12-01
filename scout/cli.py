"""Run the research pipeline locally, no hosting or Google Sheet needed.

    python -m scout.cli "Willamette Valley" --kind Region --out leads.csv
    python -m scout.cli "Saperavi" --kind Varietal --known my_tracker.csv

Reads model keys from the environment (or a .env file in the current folder): PARLEY_API_KEY and/or
OPENROUTER_API_KEY. Progress goes to the terminal; leads go to a CSV. Never sends email.
"""
import argparse, csv, os, sys


def load_dotenv(path=".env"):
    if not os.path.exists(path):
        return
    for line in open(path):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main(argv=None):
    load_dotenv()
    os.environ.setdefault("DATA_DIR", os.path.abspath("data"))
    from . import config
    from .llm import LLM
    from .web import Web
    from .pipeline import Researcher, SEARCHES, norm_name
    from .emails import domain_of

    ap = argparse.ArgumentParser(description="Find named sponsor contacts for a wine region, varietal or theme.")
    ap.add_argument("query", help='e.g. "Willamette Valley", "Saperavi", "women-led wineries"')
    ap.add_argument("--kind", choices=sorted(SEARCHES), default="Region")
    ap.add_argument("--notes", default="", help="hints for the agent")
    ap.add_argument("--known", help="CSV of contacts you already have; any column named like name/entity/company/email is used to skip them")
    ap.add_argument("--out", default="leads.csv")
    a = ap.parse_args(argv)

    os.makedirs(config.DATA_DIR, exist_ok=True)
    llm = LLM()
    if not llm.available():
        sys.exit("No model key found. Set PARLEY_API_KEY and/or OPENROUTER_API_KEY (see .env.example).")
    known = {"names": set(), "emails": set(), "domains": set()}
    if a.known:
        with open(a.known, newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                for k, v in row.items():
                    k, v = (k or "").lower(), (v or "").strip()
                    if not v:
                        continue
                    if "email" in k:
                        for e in v.replace(";", " ").replace(",", " ").split():
                            if "@" in e:
                                e = e.strip("<>").lower(); known["emails"].add(e); known["domains"].add(domain_of(e))
                    elif any(w in k for w in ("entity", "sponsor", "company", "organi", "producer", "name")) and "first" not in k and "last" not in k:
                        known["names"].add(norm_name(v))
    log = lambda lvl, msg: print(f"[{lvl}] {msg}", file=sys.stderr, flush=True)
    leads = list(Researcher(llm, Web(), log).run_input({"query": a.query, "kind": a.kind, "notes": a.notes}, known, set(), set()))
    cols = ["sponsor_name", "org_type", "first_name", "last_name", "title", "email", "email_confidence", "email_source",
            "region", "wine_types", "website", "background", "why", "personal_hook", "wine_or_brand", "sources"]
    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader(); w.writerows(leads)
    print(f"{len(leads)} lead(s) written to {a.out}. Parley spend so far: ${llm.spend.total():.4f}", file=sys.stderr)


if __name__ == "__main__":
    main()
