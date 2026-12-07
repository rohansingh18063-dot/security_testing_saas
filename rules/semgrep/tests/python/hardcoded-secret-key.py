# Test file for audit-py-hardcoded-secret-key. All values are obviously fake.
import os

from flask import Flask

app = Flask(__name__)

# ruleid: audit-py-hardcoded-secret-key
app.secret_key = "fake-flask-secret-key-0123456789abcdef"

# ruleid: audit-py-hardcoded-secret-key
SECRET_KEY = "fake-flask-secret-key-0123456789abcdef"

# ruleid: audit-py-hardcoded-secret-key
app.config["SECRET_KEY"] = "fake-flask-secret-key-0123456789abcdef"

# ruleid: audit-py-hardcoded-secret-key
app.config.update(SECRET_KEY="fake-flask-secret-key-0123456789abcdef")


class Config:
    # ruleid: audit-py-hardcoded-secret-key
    SECRET_KEY = "fake-flask-secret-key-0123456789abcdef"


# ---- look-alikes that must not match ----

# ok: audit-py-hardcoded-secret-key
SECRET_KEY = os.environ["SESSION_SECRET"]

# ok: audit-py-hardcoded-secret-key
app.secret_key = os.environ.get("SESSION_SECRET")

# ok: audit-py-hardcoded-secret-key
SECRET_KEY_FILE = "/run/secrets/session_secret"

# ok: audit-py-hardcoded-secret-key
app.config["SESSION_COOKIE_NAME"] = "notes_session"

# ok: audit-py-hardcoded-secret-key
SECRET_KEY = ""
