# Test cases for phase2/rules/semgrep/api-routes/flask.yml (NOT RUN YET; decorator range semantics UNVERIFIED).
# UNCERTAIN: the "ruleid: a, b" comma form for two rules matching the same line (semgrep documents it; verify).
# ruleid: api-route-py-import-flask
from flask import Blueprint, Flask, request

# ruleid: api-route-py-import-from-as
from auth import bp as auth_bp
# ruleid: api-route-py-import-from
from db import init_db

app = Flask(__name__)
# ruleid: api-route-flask-register
app.register_blueprint(auth_bp)
# ruleid: api-route-flask-register-prefix
app.register_blueprint(other_bp, url_prefix="/other")

# ruleid: api-route-flask-blueprint-prefix
bp = Blueprint("auth", __name__, url_prefix="/auth")
# ok: api-route-flask-blueprint-prefix
plain_bp = Blueprint("plain", __name__)

# ruleid: api-route-flask-before-request-auth
bp.before_request(check_auth)
# ok: api-route-flask-before-request-auth
bp.before_request(add_headers)


# ruleid: api-route-flask-route
@app.route("/")
def index():
    return "ok"


# ruleid: api-route-flask-route, api-route-flask-route-methods
@app.route("/notes", methods=["POST"])
def add():
    return "ok"


# ruleid: api-route-flask-route
@app.route("/ping", strict_slashes=False)
def ping():
    return "ok"


# ruleid: api-route-flask-route-dynamic
@app.route(NOTES_PATH)
def notes():
    return "ok"


# ruleid: api-route-flask-route-dynamic
@app.route(f"/users/{PREFIX}")
def users():
    return "ok"


# semgrep reports a decorated function from its FIRST decorator line, so both rules match here
# ruleid: api-route-py-auth-decorator, api-route-flask-route
@login_required
@app.route("/me")
def me():
    return "ok"


# ok: api-route-flask-route
@app.errorhandler(404)
def not_found(e):
    return "nope", 404


# ok: api-route-flask-route
@app.before_request
def before():
    pass
