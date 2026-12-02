import unittest
from scout.emails import extract_emails, infer_pattern, guess, match_published, is_generic, domain_of
from scout.jsonx import last_json
from scout.pipeline import norm_name, role_score
from scout.web import Web, blocked


class Emails(unittest.TestCase):
    def test_extract_and_obfuscated(self):
        html = '<a href="mailto:Jane.Doe@Halter.com">x</a> info [at] halter [dot] com logo@2x.png'
        self.assertEqual(extract_emails(html), ["info@halter.com", "jane.doe@halter.com"])

    def test_pattern(self):
        known = [("Jane", "Doe", "jane.doe@x.com"), ("Bob", "Ray", "bob.ray@x.com")]
        self.assertEqual(infer_pattern(known), "first.last")
        self.assertEqual(guess("Émile", "Zola", "x.com", "first.last"), "emile.zola@x.com")
        self.assertEqual(infer_pattern([("Jane", "Doe", "jdoe@x.com")]), "flast")
        self.assertIsNone(guess("Jane", "", "x.com", "flast"))

    def test_match_published(self):
        self.assertEqual(match_published("Philip", "O'Conor", ["info@ws.com", "philip@ws.com"]), "philip@ws.com")
        self.assertEqual(match_published("Yvette", "Sherer", ["ysherer@grgich.com"]), "ysherer@grgich.com")
        self.assertIsNone(match_published("Ann", "Lee", ["info@a.com"]))

    def test_misc(self):
        self.assertTrue(is_generic("Info@a.com"))
        self.assertEqual(domain_of("https://www.halterranch.com/about"), "halterranch.com")
        self.assertEqual(domain_of("a@b.org"), "b.org")


class Misc(unittest.TestCase):
    def test_last_json(self):
        self.assertEqual(last_json('<think>{"a":1}</think> sure: ```json\n{"orgs": [{"n": "x}"}]}\n```'), {"orgs": [{"n": "x}"}]})
        self.assertIsNone(last_json("no json"))

    def test_names_roles(self):
        self.assertEqual(norm_name("Halter Ranch Winery, Inc."), "halter ranch")
        self.assertEqual(norm_name("The Vice Wines"), "vice")
        self.assertGreater(role_score("Northeast Regional Manager"), role_score("Marketing Director"))
        self.assertGreater(role_score("Brand Manager"), role_score("CEO"))

    def test_links_and_blocking(self):
        html = ('<a href="/our-team">Team</a><a href="https://other.com/team">x</a>'
                '<a href="/shop">Shop</a><a href="/contact-us">Contact</a><a href="/our-team#a">Team</a>')
        self.assertEqual(Web.candidate_links(html, "https://www.w.com/"), ["https://www.w.com/our-team", "https://www.w.com/contact-us"])
        self.assertTrue(blocked("https://www.linkedin.com/in/x"))
        self.assertFalse(blocked("https://halterranch.com"))


class SearchRelevance(unittest.TestCase):
    def test_terms(self):
        from scout.web import query_terms
        self.assertEqual(query_terms("Willamette Valley wine distributor Massachusetts"), ["willamette", "valley"])
        self.assertEqual(query_terms("wine distributor Boston"), ["wine", "distributor", "boston"])

    def test_junk_engine_skipped(self):
        import sys, types
        from unittest import mock
        junk = [{"title": "Nutrición", "href": "https://es.wikipedia.org/wiki/N", "body": "alimentos"}] * 7
        good = [{"title": "Domaine Drouhin Oregon", "href": "https://www.domainedrouhin.com/", "body": "Willamette Valley Pinot"},
                {"title": "Willamette Valley Wineries", "href": "https://willamettewines.com/", "body": "member wineries"},
                {"title": "Unrelated", "href": "https://x.example/", "body": "nothing"}]
        calls = []
        class FakeDDGS:
            def __init__(self, timeout=10): pass
            def text(self, q, max_results=8, backend=""):
                calls.append(backend)
                return junk if backend == "duckduckgo" else good
        with mock.patch.dict(sys.modules, {"ddgs": types.SimpleNamespace(DDGS=FakeDDGS)}):
            out = Web().search("Willamette Valley wineries")
        self.assertEqual(calls[:2], ["duckduckgo", "brave"])           # junk engine rejected, next tried
        self.assertEqual([r["url"] for r in out], ["https://www.domainedrouhin.com/", "https://willamettewines.com/"])


if __name__ == "__main__":
    unittest.main()
