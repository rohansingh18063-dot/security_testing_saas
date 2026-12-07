"""Notes app (INTENTIONALLY INSECURE test fixture; never deploy)."""
import base64
import pickle

from flask import Flask, request, session, render_template_string

import config
from auth import bp as auth_bp
from db import init_db, search_notes, add_note

app = Flask(__name__)
app.secret_key = config.SECRET_KEY
app.register_blueprint(auth_bp)


@app.route("/")
def index():
    return "Notes app"


@app.route("/notes")
def notes():
    rows = search_notes(session.get("user", ""), request.args.get("q", ""))
    return {"notes": [dict(r) for r in rows]}


@app.route("/notes", methods=["POST"])
def create_note():
    add_note(session.get("user", ""), request.form["title"], request.form["body"])
    return "", 201


@app.route("/greet")
def greet():
    name = request.args.get("name", "friend")
    return render_template_string("<h1>Hello " + name + "</h1>")


@app.route("/prefs")
def prefs():
    raw = request.cookies.get("prefs", "")
    data = pickle.loads(base64.b64decode(raw))
    return {"prefs": data}


if __name__ == "__main__":
    init_db()
    app.run(host="0.0.0.0", port=5000, debug=True)
