"""Model access over plain HTTP (OpenAI-compatible chat completions).

Parley (MIT) writes what officers read; OpenRouter free models do bulk extraction. Each role
tries its providers in order and falls through on errors, empty output, or Parley's content
filter (finish_reason == "content_filter"). Parley spend is read from the x-parley-v1-cost
header and capped at PARLEY_CAP_USD across all jobs.
"""
import json, os, threading
import httpx
from . import config

ROLE_ORDER = {"extract": ["openrouter", "parley"], "write": ["parley", "openrouter"]}


class Spend:
    def __init__(self, path):
        self.path, self.lock = path, threading.Lock()

    def total(self):
        try:
            with open(self.path) as f:
                return float(json.load(f).get("parley_usd", 0))
        except (OSError, ValueError):
            return 0.0

    def add(self, usd):
        with self.lock:
            t = self.total() + usd
            os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
            with open(self.path, "w") as f:
                json.dump({"parley_usd": round(t, 6)}, f)
            return t


class LLM:
    def __init__(self, spend_path=None, transport=None):
        self.spend = Spend(spend_path or os.path.join(config.DATA_DIR, "spend.json"))
        self.http = httpx.Client(timeout=180, transport=transport)
        self.providers = {}
        if config.PARLEY_API_KEY:
            self.providers["parley"] = (config.PARLEY_BASE_URL, config.PARLEY_API_KEY, config.PARLEY_MODEL)
        if config.OPENROUTER_API_KEY:
            self.providers["openrouter"] = (config.OPENROUTER_BASE_URL, config.OPENROUTER_API_KEY, config.OPENROUTER_MODEL)

    def available(self):
        return sorted(self.providers)

    def check(self):
        """Try each configured provider with a tiny request; returns {name: "ok" | reason}."""
        out = {}
        for name, (base, key, model) in self.providers.items():
            try:
                r = self.http.post(f"{base.rstrip('/')}/chat/completions", headers={"Authorization": f"Bearer {key}"},
                                   json={"model": model, "max_tokens": 5, "messages": [{"role": "user", "content": "Say ok"}]})
                if name == "parley" and r.headers.get("x-parley-v1-cost"):
                    self.spend.add(float(r.headers["x-parley-v1-cost"]))
                out[name] = "ok" if r.status_code == 200 else f"HTTP {r.status_code}: {r.text[:120]}"
            except httpx.HTTPError as e:
                out[name] = f"{type(e).__name__}"
        return out

    def chat(self, role, system, user, max_tokens=1500):
        errors = []
        for name in ROLE_ORDER[role]:
            if name not in self.providers:
                continue
            if name == "parley" and self.spend.total() >= config.PARLEY_CAP_USD:
                errors.append("parley: spending cap reached")
                continue
            base, key, model = self.providers[name]
            body = {"model": model, "max_tokens": max_tokens, "temperature": 0.2,
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
            if name == "openrouter":
                body["reasoning"] = {"exclude": True}   # keep chain-of-thought out of content
            try:
                r = self.http.post(f"{base.rstrip('/')}/chat/completions", json=body,
                                   headers={"Authorization": f"Bearer {key}"})
                if name == "parley" and r.headers.get("x-parley-v1-cost"):
                    self.spend.add(float(r.headers["x-parley-v1-cost"]))
                if r.status_code != 200:
                    errors.append(f"{name}: HTTP {r.status_code} {r.text[:160]}")
                    continue
                choice = r.json()["choices"][0]
                if choice.get("finish_reason") == "content_filter":
                    errors.append(f"{name}: content filter")
                    continue
                text = (choice.get("message", {}).get("content") or "").strip()
                if text:
                    return text, name
                errors.append(f"{name}: empty reply")
            except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
                errors.append(f"{name}: {type(e).__name__}: {str(e)[:160]}")
        raise RuntimeError("no model answered (" + "; ".join(errors or ["no model keys configured"]) + ")")
