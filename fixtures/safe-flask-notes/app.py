"""Notes app (safe twin of vuln-flask-notes)."""
import json

from flask import Flask, request, session, render_template_string

import config
from auth import bp as auth_bp
from db import init_db, list_notes, search_notes, add_note

app = Flask(__name__)
app.secret_key = config.SECRET_KEY
app.logger.setLevel(config.LOG_LEVEL.upper())
app.register_blueprint(auth_bp)

# Constant template: autoescaped, user input is passed as a variable.
GREETING_TEMPLATE = "<h1>Hello {{ name }}</h1>"
# Preferences are stored as JSON. We do not use pickle for user-controlled data.
BANNER_TEMPLATE = "<p>Welcome to Notes</p>"


@app.route("/")
def index():
    return render_template_string(BANNER_TEMPLATE)


@app.route("/notes")
def notes():
    owner = session.get("user", "")
    term = request.args.get("q")
    rows = search_notes(owner, term) if term else list_notes(owner)
    return {"notes": [dict(r) for r in rows]}


@app.route("/notes", methods=["POST"])
def create_note():
    add_note(session.get("user", ""), request.form["title"], request.form["body"])
    return "", 201


@app.route("/greet")
def greet():
    name = request.args.get("name", "friend")
    return render_template_string(GREETING_TEMPLATE, name=name)


@app.route("/prefs")
def prefs():
    raw = request.cookies.get("prefs", "{}")
    try:
        data = json.loads(raw)
    except ValueError:
        data = {}
    return {"prefs": data}


if __name__ == "__main__":
    init_db()
    app.run(host="127.0.0.1", port=5000, debug=config.DEBUG)
