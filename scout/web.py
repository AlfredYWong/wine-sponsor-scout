"""Web search (DuckDuckGo via ddgs, no key) and polite page fetching. Never LinkedIn."""
import re
from urllib.parse import urljoin, urlparse
import httpx
from . import config

BLOCKED_HOSTS = ("linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com", "tiktok.com")
PAGE_HINTS = re.compile(r"team|about|staff|people|leadership|contact|trade|press|media|our-story|who-we-are|"
                        r"sales|distribut|import|partners|portfolio|careers|management", re.I)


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
        """Try free engines in turn until one answers; data-centre IPs are often refused by some."""
        if self._search:
            return self._search(query, n)
        from ddgs import DDGS
        for backend in self.BACKENDS:
            try:
                rows = DDGS(timeout=10).text(query, max_results=n, backend=backend) or []
            except Exception:
                rows = []
            out = [{"title": r.get("title", ""), "url": r.get("href", ""), "snippet": r.get("body", "")}
                   for r in rows if r.get("href") and not blocked(r["href"])
                   and not any(a in r["href"] for a in self.AD_HOSTS)]
            if out:
                return out
        return []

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
