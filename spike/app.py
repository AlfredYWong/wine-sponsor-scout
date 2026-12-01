"""Maritime spike: discover how Maritime talks to a custom container.

Logs every inbound request (method, path, headers minus secrets, body) and
answers every path with 200 + JSON, so `maritime chat` and cron triggers both
show up in `maritime logs`. A background thread also ticks every TICK_SECONDS
to test whether the container stays alive between triggers.
No secrets, no network calls out.
"""
import json, os, sys, threading, time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8080"))
TICK_SECONDS = int(os.environ.get("TICK_SECONDS", "600"))
DATA = os.environ.get("DATA_DIR", "/data")
STARTED = datetime.now(timezone.utc).isoformat()
SECRET_HEADERS = {"authorization", "cookie", "x-api-key", "proxy-authorization"}
counts = {"requests": 0, "ticks": 0}


def log(event, **kw):
    line = json.dumps({"t": datetime.now(timezone.utc).isoformat(), "event": event, **kw})
    print(line, flush=True)
    try:
        with open(os.path.join(DATA, "spike.log"), "a") as f:
            f.write(line + "\n")
    except OSError as e:
        print(json.dumps({"event": "data_dir_unwritable", "err": str(e)}), flush=True)


class H(BaseHTTPRequestHandler):
    def _handle(self):
        counts["requests"] += 1
        n = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(n).decode("utf-8", "replace") if n else ""
        hdrs = {k: ("<redacted>" if k.lower() in SECRET_HEADERS else v) for k, v in self.headers.items()}
        log("request", method=self.command, path=self.path, headers=hdrs, body=body[:2000])
        reply = {
            "ok": True,
            "response": f"spike alive since {STARTED}; requests={counts['requests']} ticks={counts['ticks']}",
            "reply": "spike ok",
        }
        out = json.dumps(reply).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_POST = do_PUT = _handle

    def log_message(self, *a):  # silence default access log; we log ourselves
        pass


def ticker():
    while True:
        time.sleep(TICK_SECONDS)
        counts["ticks"] += 1
        log("tick", n=counts["ticks"])


if __name__ == "__main__":
    env_names = sorted(k for k in os.environ if k.isupper())
    log("boot", port=PORT, python=sys.version.split()[0], data_dir=DATA,
        data_writable=os.access(DATA, os.W_OK), env_names=env_names)
    threading.Thread(target=ticker, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
