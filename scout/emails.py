"""Find, infer and sanity-check email addresses. Never pings mailboxes (SMTP probing)."""
import re, functools, unicodedata

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}")
OBFUSCATED_RE = re.compile(r"([A-Za-z0-9._%+-]+)\s*[\[(]\s*at\s*[\])]\s*([A-Za-z0-9-]+(?:\s*[\[(]\s*dot\s*[\])]\s*[A-Za-z0-9-]+)+)", re.I)
GENERIC = {"info", "sales", "contact", "hello", "office", "events", "event", "marketing", "trade", "orders",
           "wine", "wines", "admin", "support", "customerservice", "service", "inquiries", "enquiries",
           "media", "press", "pr", "donations", "concierge", "team", "mail", "general", "tastingroom", "visit",
           "club", "wineclub", "reservations", "hospitality", "gifting", "gifts", "shop", "store", "help", "hr", "jobs", "careers"}
BAD_SUFFIX = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".css", ".js")


def ascii_fold(s):
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()


def extract_emails(html_or_text):
    found = set()
    for m in EMAIL_RE.findall(html_or_text or ""):
        e = m.strip(".'").lower()
        if not e.endswith(BAD_SUFFIX) and "example." not in e and "sentry" not in e:
            found.add(e)
    for user, dom in OBFUSCATED_RE.findall(html_or_text or ""):
        dom = re.sub(r"\s*[\[(]\s*dot\s*[\])]\s*", ".", dom, flags=re.I)
        found.add(f"{user}@{dom}".lower())
    return sorted(found)


def domain_of(email_or_url):
    s = (email_or_url or "").lower()
    if "@" in s:
        s = s.split("@", 1)[1]
    s = re.sub(r"^https?://", "", s).split("/")[0].split(":")[0]
    return s[4:] if s.startswith("www.") else s


def is_generic(email):
    return email.split("@")[0].lower() in GENERIC


def _parts(first, last):
    f = re.sub(r"[^a-z]", "", ascii_fold(first))
    l = re.sub(r"[^a-z]", "", ascii_fold((last or "").split()[-1] if last else ""))
    return f, l


PATTERNS = {
    "first.last": lambda f, l: f"{f}.{l}",
    "flast": lambda f, l: f"{f[:1]}{l}",
    "first": lambda f, l: f,
    "firstl": lambda f, l: f"{f}{l[:1]}",
    "first_last": lambda f, l: f"{f}_{l}",
    "firstlast": lambda f, l: f"{f}{l}",
    "f.last": lambda f, l: f"{f[:1]}.{l}",
    "last": lambda f, l: l,
}


def infer_pattern(known):
    """known: list of (first, last, email). Returns the pattern name most addresses follow, or None."""
    votes = {}
    for first, last, email in known:
        f, l = _parts(first, last)
        local = email.split("@")[0].lower()
        if not f:
            continue
        for name, fn in PATTERNS.items():
            if (l or name in ("first",)) and fn(f, l) == local:
                votes[name] = votes.get(name, 0) + 1
                break
    return max(votes, key=votes.get) if votes else None


def guess(first, last, domain, pattern):
    f, l = _parts(first, last)
    if not f or not pattern or (not l and pattern != "first"):
        return None
    return f"{PATTERNS[pattern](f, l)}@{domain}"


def match_published(first, last, emails):
    """A published address that clearly belongs to this person (name parts in the local part)."""
    f, l = _parts(first, last)
    for e in emails:
        local = re.sub(r"[^a-z]", "", e.split("@")[0])
        if l and len(l) > 1 and l in local and (f[:1] and local.startswith(f[:1]) or f in local):
            return e
        if f and len(f) > 2 and local == f:
            return e
    return None


@functools.lru_cache(maxsize=512)
def has_mx(domain):
    try:
        import dns.resolver
        dns.resolver.resolve(domain, "MX", lifetime=6)
        return True
    except Exception:
        return False
