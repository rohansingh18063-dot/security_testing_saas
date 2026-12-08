# Test file for audit-py-path-traversal-request-data.
import os
import shutil
from pathlib import Path

from flask import Flask, abort, request, send_file
from werkzeug.utils import secure_filename

app = Flask(__name__)
ROOT = "/srv/files"


@app.route("/dl")
def download():
    name = request.args.get("name", "")
    # ruleid: audit-py-path-traversal-request-data
    return send_file(os.path.join(ROOT, name))


@app.route("/read")
def read_file():
    # ruleid: audit-py-path-traversal-request-data
    with open(request.args["f"]) as fh:
        return fh.read()


def under_root(rel):
    return os.path.join(ROOT, rel)


@app.route("/via-helper")
def via_helper():
    target = under_root(request.form["rel"])
    # ruleid: audit-py-path-traversal-request-data
    return open(target, "rb").read()


@app.route("/rm", methods=["POST"])
def remove():
    # ruleid: audit-py-path-traversal-request-data
    os.remove(ROOT + "/" + request.json["name"])
    return "ok"


@app.route("/pl")
def pathlib_read():
    name = request.args["n"]
    # ruleid: audit-py-path-traversal-request-data
    return Path(ROOT, name).read_text()


# ---- look-alikes that must not match ----


@app.route("/dl-safe")
def download_safe():
    name = secure_filename(request.args.get("name", ""))
    # ok: audit-py-path-traversal-request-data
    return send_file(os.path.join(ROOT, name))


@app.route("/basename")
def basename_only():
    name = os.path.basename(request.args["name"])
    # ok: audit-py-path-traversal-request-data
    return open(os.path.join(ROOT, name)).read()


@app.route("/checked")
def checked():
    path = os.path.realpath(os.path.join(ROOT, request.args["p"]))
    if not path.startswith(os.path.realpath(ROOT) + os.sep):
        abort(400)
    # ok: audit-py-path-traversal-request-data
    return open(path).read()


@app.route("/checked-relative")
def checked_relative():
    p = Path(ROOT, request.args["p"]).resolve()
    if not p.is_relative_to(ROOT):
        abort(400)
    # ok: audit-py-path-traversal-request-data
    return open(p).read()


@app.route("/constant")
def constant_file():
    flag = request.args.get("x")
    # ok: audit-py-path-traversal-request-data
    return open("/etc/app/banner.txt").read() + str(flag)
