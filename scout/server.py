"""HTTP front for Maritime. `maritime chat` / the Sheet's Run button arrive as POST /chat with
{"message": "<json command>"}; the reply goes back in {"response": "<json>"}.

Commands (the message is JSON):
  {"cmd":"ping"}                                   -> health + which models are configured
  {"cmd":"run", "job": {...}}                      -> queues a job, replies at once with job_id
  {"cmd":"results", "job_id":..., "lead_cursor":n, "log_cursor":m} -> new leads/logs since the cursors
If APP_SECRET is set, every command must carry the same "secret".
"""
import json, os, queue, threading, traceback, uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from . import config
from .llm import LLM
from .web import Web
from .pipeline import Researcher, norm_name
from .emails import domain_of

PAGE = 25
_lock = threading.Lock()
_jobs = queue.Queue()


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def job_path(job_id):
    return os.path.join(config.DATA_DIR, "jobs", f"{job_id}.json")


def load(job_id):
    try:
        with open(job_path(job_id)) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def save(job):
    os.makedirs(os.path.join(config.DATA_DIR, "jobs"), exist_ok=True)
    tmp = job_path(job["id"]) + ".tmp"
    with open(tmp, "w") as f:
        json.dump(job, f)
    os.replace(tmp, job_path(job["id"]))


def run_job(job_id, llm=None, web=None):
    job = load(job_id)
    def log(level, msg):
        with _lock:
            job["log"].append({"t": now(), "level": level, "msg": msg})
            save(job)
    try:
        job["status"] = "running"; save(job)
        llm = llm or LLM(); web = web or Web()
        if not llm.available():
            raise RuntimeError("no model keys set (PARLEY_API_KEY / OPENROUTER_API_KEY)")
        spec = job["spec"]
        k = spec.get("known") or {}
        known = {"names": {norm_name(n) for n in k.get("names", [])} - {""},
                 "emails": {e.lower() for e in k.get("emails", [])},
                 "domains": {domain_of(d) for d in k.get("domains", [])} | {domain_of(e) for e in k.get("emails", []) if "@" in e}}
        known["domains"] -= {"gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "mit.edu", "icloud.com", "aol.com"}
        warm = {norm_name(n) for n in spec.get("warm", [])}
        declined = {norm_name(n) for n in spec.get("declined", [])}
        r = Researcher(llm, web, log)
        for inp in spec.get("inputs", []):
            n, err = 0, ""
            try:
                for lead in r.run_input(inp, known, warm, declined):
                    with _lock:
                        job["leads"].append(lead); save(job)
                    n += 1
            except Exception as e:
                err = f"{type(e).__name__}: {e}"
                log("error", f"'{inp.get('query')}' failed: {err}")
            with _lock:
                job["done_rows"].append({"row": inp.get("row"), "leads": n, "error": err[:200]}); save(job)
            if not err:
                log("info", f"'{inp.get('query')}' done: {n} lead(s)")
        job["status"] = "done"
    except Exception as e:
        job["status"] = "error"
        job["log"].append({"t": now(), "level": "error", "msg": f"{type(e).__name__}: {e}"})
        print(traceback.format_exc(), flush=True)
    job["finished"] = now()
    with _lock:
        save(job)


def worker():
    while True:
        job_id = _jobs.get()
        run_job(job_id)


def handle(cmd):
    if config.REQUIRE_SECRET and len(config.APP_SECRET) < 16:
        return {"ok": False, "error": "server misconfigured: REQUIRE_SECRET is on but APP_SECRET is missing or short"}
    if config.APP_SECRET and cmd.get("secret") != config.APP_SECRET:
        return {"ok": False, "error": "bad secret"}
    c = cmd.get("cmd")
    if c == "ping":
        llm = LLM()
        out = {"ok": True, "models": llm.available(), "parley_spend_usd": round(llm.spend.total(), 4),
               "parley_cap_usd": config.PARLEY_CAP_USD}
        if cmd.get("check"):
            out["model_check"] = llm.check()
        return out
    if c == "run":
        spec = cmd.get("job") or {}
        if not spec.get("inputs"):
            return {"ok": False, "error": "no inputs"}
        token = str(spec.get("client_token", ""))
        tok_path = os.path.join(config.DATA_DIR, "jobs", f"token-{token}") if token.replace("-", "").isalnum() else None
        if tok_path and os.path.exists(tok_path):      # the Sheet retried the same click: don't start twice
            with open(tok_path) as f:
                return {"ok": True, "job_id": f.read().strip(), "queued": _jobs.qsize(), "duplicate": True}
        job = {"id": uuid.uuid4().hex[:10], "created": now(), "status": "queued", "spec": spec,
               "leads": [], "log": [], "done_rows": []}
        save(job)
        if tok_path:
            with open(tok_path, "w") as f:
                f.write(job["id"])
        _jobs.put(job["id"])
        return {"ok": True, "job_id": job["id"], "queued": _jobs.qsize()}
    if c == "results":
        job = load(str(cmd.get("job_id", "")))
        if not job:
            return {"ok": False, "error": "unknown job"}
        lc, gc = int(cmd.get("lead_cursor", 0)), int(cmd.get("log_cursor", 0))
        leads = job["leads"][lc: lc + PAGE]
        return {"ok": True, "status": job["status"], "epoch": job.get("epoch", 0), "leads": leads, "lead_cursor": lc + len(leads),
                "more": lc + len(leads) < len(job["leads"]), "log": job["log"][gc:], "log_cursor": len(job["log"]),
                "done_rows": job["done_rows"]}
    return {"ok": False, "error": "unknown command; use ping, run or results"}


class H(BaseHTTPRequestHandler):
    def _send(self, obj, code=200):
        out = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_GET(self):  # Maritime polls /, /schedules, /maritime/turns; answer them all
        self._send({"ok": True, "service": "wine-sponsor-scout"})

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(n).decode("utf-8", "replace") if n else ""
        try:
            msg = json.loads(raw).get("message", "") if raw.strip().startswith("{") else raw
        except ValueError:
            msg = raw
        try:
            cmd = json.loads(msg) if isinstance(msg, str) and msg.strip().startswith("{") else {"cmd": str(msg).strip().lower()}
            reply = handle(cmd)
        except Exception as e:
            reply = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        self._send({"response": json.dumps(reply)})

    def log_message(self, *a):
        pass


def main():
    os.makedirs(os.path.join(config.DATA_DIR, "jobs"), exist_ok=True)
    # resume jobs interrupted by a restart or sleep
    for f in sorted(os.listdir(os.path.join(config.DATA_DIR, "jobs"))):
        j = load(f[:-5]) if f.endswith(".json") and not f.startswith("token-") else None
        if j and j["status"] in ("queued", "running"):
            j["status"] = "queued"; j["leads"] = []; j["done_rows"] = []; j["epoch"] = j.get("epoch", 0) + 1
            j["log"].append({"t": now(), "level": "warn", "msg": "restarted after the agent rebooted"})
            save(j); _jobs.put(j["id"])
    threading.Thread(target=worker, daemon=True).start()
    print(json.dumps({"event": "boot", "port": config.PORT, "models": LLM().available()}), flush=True)
    ThreadingHTTPServer(("0.0.0.0", config.PORT), H).serve_forever()


if __name__ == "__main__":
    main()
