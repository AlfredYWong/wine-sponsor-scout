"""All settings come from environment variables (Maritime env vars in production)."""
import os

def _f(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)

PORT = int(os.environ.get("PORT", "8080"))
DATA_DIR = os.environ.get("DATA_DIR", "/data")
APP_SECRET = os.environ.get("APP_SECRET", "")          # shared with the Sheet script
# On a host with a public URL (anything but Maritime's private agents) the secret is the only lock: require it.
REQUIRE_SECRET = os.environ.get("REQUIRE_SECRET", "") in ("1", "true", "yes")

PARLEY_API_KEY = os.environ.get("PARLEY_API_KEY", "")
PARLEY_BASE_URL = os.environ.get("PARLEY_BASE_URL", "https://parley.api.mit.edu/v1")
PARLEY_MODEL = os.environ.get("PARLEY_MODEL", "claude-sonnet-5-5")
PARLEY_CAP_USD = _f("PARLEY_CAP_USD", "8")

OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")
OPENROUTER_BASE_URL = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
OPENROUTER_MODEL = os.environ.get("OPENROUTER_MODEL", "openrouter/free")

MAX_ORGS_PER_INPUT = int(os.environ.get("MAX_ORGS_PER_INPUT", "8"))
MAX_PAGES_PER_ORG = int(os.environ.get("MAX_PAGES_PER_ORG", "6"))
MAX_CONTACTS_PER_ORG = int(os.environ.get("MAX_CONTACTS_PER_ORG", "2"))
USER_AGENT = os.environ.get("USER_AGENT", "wine-sponsor-scout/0.1 (student wine club sponsor research)")
