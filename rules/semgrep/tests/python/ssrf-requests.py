# Test file for audit-py-ssrf-requests-request-data.
import requests
from flask import Flask, request

app = Flask(__name__)

ALLOWED_API = "https://api.example.com/v1/items"


@app.route("/fetch")
def vuln_direct():
    # ruleid: audit-py-ssrf-requests-request-data
    return requests.get(request.args["url"]).text


@app.route("/fetch2")
def vuln_variable():
    target = request.form.get("target")
    # ruleid: audit-py-ssrf-requests-request-data
    return requests.post(target, json={"x": 1}).text


@app.route("/fetch3")
def vuln_keyword_url():
    # ruleid: audit-py-ssrf-requests-request-data
    return requests.get(url=request.json["url"]).text


@app.route("/fetch4")
def vuln_fstring_host():
    host = request.args.get("host")
    # ruleid: audit-py-ssrf-requests-request-data
    return requests.get(f"http://{host}/status").text


# ---- look-alikes that must not match ----

@app.route("/ok1")
def ok_constant_url_user_param():
    # User data only goes into query parameters of a constant URL.
    # ok: audit-py-ssrf-requests-request-data
    return requests.get(ALLOWED_API, params={"q": request.args.get("q")}).text


@app.route("/ok2")
def ok_constant_literal():
    # ok: audit-py-ssrf-requests-request-data
    return requests.get("https://api.example.com/health").text


@app.route("/ok3")
def ok_constant_url_json_body():
    # ok: audit-py-ssrf-requests-request-data
    return requests.post(ALLOWED_API, json=request.get_json()).text
