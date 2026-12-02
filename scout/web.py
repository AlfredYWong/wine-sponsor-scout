"""Web search (DuckDuckGo via ddgs, no key) and polite page fetching. Never LinkedIn."""
import re
from urllib.parse import urljoin, urlparse
import httpx
from . import config

BLOCKED_HOSTS = ("linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com", "tiktok.com")
PAGE_HINTS = re.compile(r"team|about|staff|people|leadership|contact|trade|press|media|our-story|who-we-are|"
                        r"sales|distribut|import|partners|portfolio|careers|management", re.I)


GENERIC_WORDS = {"wine", "wines", "winery", "wineries", "producer", "producers", "estate", "estates", "importer",
                 "importers", "distributor", "distributors", "massachusetts", "england", "boston", "association",
                 "member", "members", "best", "official", "promotion", "board", "wholesale", "portfolio", "usa",
                 "the", "and", "for", "with", "site", "team", "staff", "contact", "trade"}


def query_terms(query):
    """Distinctive words of a query (e.g. 'Willamette Valley wineries' -> willamette, valley)."""
    words = [w for w in re.findall(r"[a-z0-9]+", query.lower()) if len(w) >= 3 and not w.startswith("site")]
    distinctive = [w for w in words if w not in GENERIC_WORDS]
    return distinctive or words


def relevant(query, rows):
    terms = query_terms(query)
    if not terms:
        return rows
    def hit(r):
        hay = (r.get("title", "") + " " + r.get("snippet", "") + " " + r.get("url", "")).lower()
        return any(t in hay for t in terms)
    return [r for r in rows if hit(r)]


def blocked(url):
    host = urlparse(url).netloc.lower()
    return any(host == b or host.endswith("." + b) for b in BLOCKED_HOSTS)


class Web:
    def __init__(self, transport=None, searcher=None):
        self.http = httpx.Client(timeout=20, follow_redirects=True, transport=transport,
                                 headers={"User-Agent": config.USER_AGENT})
        self._search = searcher

    BACKENDS = ("duckduckgo", "brave", "mojeek", "yahoo", "startpage", "bing", "google")
    AD_HOSTS = ("bing.com/aclick", "duckduckgo.com/y.js", "googleadservices", "doubleclick", "/aclk?")

    def search(self, query, n=8):
        """Try free engines in turn and keep the first answer that is actually about the query.

        From cloud servers some engines return unrelated filler (trending news, other languages) instead of
        refusing, so an engine's results are accepted only if most of them mention the query's distinctive words.
        """
        if self._search:
            return self._search(query, n)
        from ddgs import DDGS
        best = []
        for backend in self.BACKENDS:
            try:
                rows = DDGS(timeout=10).text(query, max_results=n, backend=backend) or []
            except Exception:
                rows = []
            out = [{"title": r.get("title", ""), "url": r.get("href", ""), "snippet": r.get("body", "")}
                   for r in rows if r.get("href") and not blocked(r["href"])
                   and not any(a in r["href"] for a in self.AD_HOSTS)]
            good = relevant(query, out)
            if out and len(good) >= max(2, 0.4 * len(out)):
                return good
            if len(good) > len(best):
                best = good
        return best

    def fetch(self, url):
        """Return (final_url, html, text) or None. Text is the readable page body."""
        if blocked(url):
            return None
        try:
            r = self.http.get(url)
        except httpx.HTTPError:
            return None
        if r.status_code != 200 or "html" not in r.headers.get("content-type", "html"):
            return None
        html = r.text[:600_000]
        text = ""
        try:
            import trafilatura
            text = trafilatura.extract(html, include_comments=False, include_tables=True, favor_recall=True) or ""
        except Exception:
            pass
        if len(text) < 200:  # team pages are often lists trafilatura drops; fall back to tag-stripping
            text = re.sub(r"(?is)<(script|style|noscript).*?</\1>", " ", html)
            text = re.sub(r"(?s)<[^>]+>", "\n", text)
            text = re.sub(r"[ \t\r]+", " ", text)
            text = re.sub(r"\n\s*\n+", "\n", text)
        return str(r.url), html, text.strip()

    @staticmethod
    def candidate_links(html, base_url, limit=12):
        """Same-site links that look like team / contact / trade pages, best first."""
        host = urlparse(base_url).netloc.lower().removeprefix("www.")
        out, seen = [], set()
        for href, label in re.findall(r"""<a[^>]+href=["']([^"'#]+)["'][^>]*>(.*?)</a>""", html, flags=re.I | re.S):
            url = urljoin(base_url, href.strip())
            p = urlparse(url)
            if p.scheme not in ("http", "https") or p.netloc.lower().removeprefix("www.") != host:
                continue
            label = re.sub(r"<[^>]+>", " ", label)
            if not (PAGE_HINTS.search(p.path) or PAGE_HINTS.search(label)):
                continue
            key = p._replace(query="", fragment="").geturl().rstrip("/")
            if key in seen or key == base_url.rstrip("/"):
                continue
            seen.add(key)
            score = sum(w in (p.path + " " + label).lower() for w in ("team", "staff", "people", "leadership", "contact", "trade", "sales"))
            out.append((score, key))
        out.sort(key=lambda x: -x[0])
        return [u for _, u in out[:limit]]
