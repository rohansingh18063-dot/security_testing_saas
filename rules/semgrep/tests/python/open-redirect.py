# Test file for audit-py-open-redirect-request-data.
from urllib.parse import urlparse

from flask import Flask, abort, redirect, request, url_for

app = Flask(__name__)
SAFE_PATHS = {"/home", "/profile"}


@app.route("/go")
def go():
    # ruleid: audit-py-open-redirect-request-data
    return redirect(request.args.get("next", "/"))


@app.route("/after")
def after():
    dest = request.form["next"]
    # ruleid: audit-py-open-redirect-request-data
    return redirect(dest, code=302)


def target_from(host):
    return "https://" + host + "/welcome"


@app.route("/helper")
def helper():
    t = target_from(request.args.get("host", ""))
    # ruleid: audit-py-open-redirect-request-data
    return redirect(t)


# ---- look-alikes that must not match ----


@app.route("/go-safe")
def go_safe():
    nxt = request.args.get("next", "/")
    if urlparse(nxt).netloc:
        abort(400)
    # ok: audit-py-open-redirect-request-data
    return redirect(nxt)


@app.route("/go-allow")
def go_allow():
    nxt = request.args.get("next", "/home")
    if nxt not in SAFE_PATHS:
        abort(400)
    # ok: audit-py-open-redirect-request-data
    return redirect(nxt)


@app.route("/go-endpoint")
def go_endpoint():
    # ok: audit-py-open-redirect-request-data
    return redirect(url_for(request.args.get("endpoint", "index")))


@app.route("/fixed")
def fixed_target():
    # ok: audit-py-open-redirect-request-data
    return redirect("/dashboard")
