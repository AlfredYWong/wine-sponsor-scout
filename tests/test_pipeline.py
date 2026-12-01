"""End-to-end pipeline and server commands with a fake model and a fake web (no network)."""
import json, os, tempfile, unittest
from unittest import mock
from scout import config, server
from scout.pipeline import Researcher

PAGES = {
    "https://halterranch.com": ("https://halterranch.com/", '<a href="/our-team">Our Team</a><a href="/contact">Contact</a>',
                                "Halter Ranch is a Paso Robles estate winery. Visit our tasting room."),
    "https://halterranch.com/our-team": ("https://halterranch.com/our-team", '<p>jane.doe@halterranch.com</p>',
                                         "Our Team\nJane Doe, Northeast Sales Manager jane.doe@halterranch.com\nBob Ray, Director of Marketing"),
    "https://halterranch.com/contact": ("https://halterranch.com/contact", "<p>info@halterranch.com</p>", "Contact us info@halterranch.com"),
}


class FakeWeb:
    def search(self, q, n=8):
        if q.startswith("site:"):
            return []
        return [{"title": "Halter Ranch", "url": "https://halterranch.com/", "snippet": "Paso Robles winery"},
                {"title": "Made up", "url": "https://news.example/x", "snippet": "news"}]

    def fetch(self, url):
        return (lambda p: (p[0], p[1], p[2]) if p else None)(PAGES.get(url.rstrip("/")))

    candidate_links = staticmethod(__import__("scout.web", fromlist=["Web"]).Web.candidate_links)


class FakeLLM:
    def __init__(self):
        self.calls = []
    def available(self):
        return ["fake"]
    def chat(self, role, system, user, max_tokens=0):
        self.calls.append(role)
        if "pick sponsor targets" in system:
            return json.dumps({"orgs": [
                {"name": "Halter Ranch", "type": "Vineyard", "website": "https://www.halterranch.com", "why": "Paso table"},
                {"name": "Ghost Winery", "type": "Vineyard", "website": "https://ghost.example", "why": "invented"},
                {"name": "Paso Wine Alliance", "type": "Association", "website": "https://halterranch.com/x", "why": "assoc"}]}), "fake"
        if "Extract facts" in system:
            return json.dumps({"facts": [{"fact": "Paso Robles estate winery.", "page": "P1"}, {"fact": "bogus", "page": "P9"}],
                               "contacts": [
                                   {"first_name": "Bob", "last_name": "Ray", "title": "Director of Marketing", "email": "", "page": "P2"},
                                   {"first_name": "Jane", "last_name": "Doe", "title": "Northeast Sales Manager", "email": "jane.doe@halterranch.com", "page": "P2"},
                                   {"first_name": "Zed", "last_name": "Fake", "title": "CEO", "email": "", "page": "P2"}],
                               "region": "Paso Robles, CA", "wine_types": "Rhône blends"}), "fake"
        return json.dumps({"personal_hook": "Your Paso Robles estate wines were a hit.", "wine_or_brand": "Halter Ranch",
                           "portfolio_suggestion": "Syrah", "why": "Paso Robles estate"}), "fake"


class Pipeline(unittest.TestCase):
    def setUp(self):
        self.logs = []
        self.r = Researcher(FakeLLM(), FakeWeb(), lambda lvl, m: self.logs.append((lvl, m)))
        self.known = {"names": set(), "emails": set(), "domains": set()}

    @mock.patch("scout.pipeline.has_mx", return_value=True)
    def test_leads(self, _):
        leads = list(self.r.run_input({"row": 3, "query": "Paso Robles", "kind": "Region", "officer": "Sam"},
                                      self.known, warm={"halter ranch"}, declined=set()))
        self.assertEqual([l["first_name"] for l in leads], ["Jane", "Bob"])          # Northeast first; Zed dropped
        jane, bob = leads
        self.assertEqual((jane["email"], jane["email_confidence"]), ("jane.doe@halterranch.com", "Published"))
        self.assertEqual((bob["email"], bob["email_confidence"]), ("bob.ray@halterranch.com", "Pattern-inferred"))
        self.assertEqual(jane["template_version"], "C")                                # warm = renewal
        self.assertNotIn("bogus", jane["background"])                                  # uncited fact dropped
        self.assertIn("[1] https://halterranch.com/", jane["sources"])
        self.assertTrue(any("ghost.example not in search results" in m for _, m in self.logs))
        self.assertTrue(any("Zed Fake" in m for _, m in self.logs))
        self.assertTrue(any("Paso Wine Alliance: association" in m for _, m in self.logs))   # associations never become leads

    @mock.patch("scout.pipeline.has_mx", return_value=True)
    def test_skip_known(self, _):
        self.known["domains"].add("halterranch.com")
        leads = list(self.r.run_input({"row": 4, "query": "Paso Robles", "kind": "Region"}, self.known, set(), set()))
        self.assertEqual(leads, [])
        self.assertTrue(any("already in the tracker" in m for _, m in self.logs))


class EmptyLLM(FakeLLM):
    def chat(self, role, system, user, max_tokens=0):
        return "I could not find any.", "fake"


class Discover(unittest.TestCase):
    def test_empty_model_reply_is_logged(self):
        logs = []
        r = Researcher(EmptyLLM(), FakeWeb(), lambda lvl, m: logs.append((lvl, m)))
        self.assertEqual(r.discover({"query": "Willamette Valley", "kind": "Region"}), [])
        self.assertTrue(any(lvl == "warn" and "no usable list" in m and "could not find" in m for lvl, m in logs))


class Secret(unittest.TestCase):
    def test_require_secret_refuses_without_one(self):
        with mock.patch.object(config, "REQUIRE_SECRET", True), mock.patch.object(config, "APP_SECRET", ""):
            self.assertIn("misconfigured", server.handle({"cmd": "ping"})["error"])


class FailingLLM(FakeLLM):
    def chat(self, *a, **k):
        raise RuntimeError("no model answered (parley: HTTP 401 Invalid user key)")


class Server(unittest.TestCase):
    def test_row_error_reported(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(config, "DATA_DIR", d):
            r = server.handle({"cmd": "run", "job": {"inputs": [{"row": 5, "query": "Saperavi", "kind": "Varietal"}]}})
            server._jobs.get_nowait()
            server.run_job(r["job_id"], llm=FailingLLM(), web=FakeWeb())
            out = server.handle({"cmd": "results", "job_id": r["job_id"]})
            self.assertEqual(out["done_rows"][0]["row"], 5)
            self.assertIn("Invalid user key", out["done_rows"][0]["error"])

    @mock.patch("scout.pipeline.has_mx", return_value=False)
    def test_run_and_results(self, _):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(config, "DATA_DIR", d), \
                mock.patch.object(config, "APP_SECRET", "s3"):
            self.assertEqual(server.handle({"cmd": "ping"})["error"], "bad secret")
            r = server.handle({"cmd": "run", "secret": "s3", "job": {"inputs": [{"row": 2, "query": "Paso Robles", "kind": "Region"}],
                                                                     "known": {"emails": ["x@other.example"]}, "declined": ["Halter Ranch"]}})
            self.assertTrue(r["ok"])
            server._jobs.get_nowait()
            r2 = server.handle({"cmd": "run", "secret": "s3", "job": {"inputs": [{"query": "x"}], "client_token": "abc-1"}})
            r3 = server.handle({"cmd": "run", "secret": "s3", "job": {"inputs": [{"query": "x"}], "client_token": "abc-1"}})
            self.assertEqual(r2["job_id"], r3["job_id"]); self.assertTrue(r3.get("duplicate"))
            server._jobs.get_nowait()
            server.run_job(r["job_id"], llm=FakeLLM(), web=FakeWeb())
            out = server.handle({"cmd": "results", "secret": "s3", "job_id": r["job_id"]})
            self.assertEqual(out["status"], "done")
            # no MX record -> no pattern guess; Bob only has the general inbox, so he is not a lead
            self.assertEqual([(l["first_name"], l["email_confidence"]) for l in out["leads"]], [("Jane", "Published")])
            self.assertEqual(out["leads"][0]["template_version"], "Officer decision")
            self.assertEqual(out["done_rows"], [{"row": 2, "leads": 1, "error": ""}])
            again = server.handle({"cmd": "results", "secret": "s3", "job_id": r["job_id"], "lead_cursor": out["lead_cursor"], "log_cursor": out["log_cursor"]})
            self.assertEqual(again["leads"], [])


if __name__ == "__main__":
    unittest.main()
