# Test file for audit-py-flask-ssti-request-data.
from flask import Flask, request, render_template_string

app = Flask(__name__)

GREETING_TEMPLATE = "<h1>Hello {{ name }}</h1>"
BANNER_TEMPLATE = "<p>Welcome to Notes</p>"


@app.route("/greet")
def vuln_concat():
    name = request.args.get("name", "friend")
    # ruleid: audit-py-flask-ssti-request-data
    return render_template_string("<h1>Hello " + name + "</h1>")


@app.route("/greet2")
def vuln_fstring():
    # ruleid: audit-py-flask-ssti-request-data
    return render_template_string(f"<h1>Hello {request.args['name']}</h1>")


@app.route("/greet3")
def vuln_direct():
    # ruleid: audit-py-flask-ssti-request-data
    return render_template_string(request.form["tpl"])


# ---- look-alikes that must not match ----

@app.route("/ok1")
def ok_constant_template_variable():
    name = request.args.get("name", "friend")
    # ok: audit-py-flask-ssti-request-data
    return render_template_string(GREETING_TEMPLATE, name=name)


@app.route("/ok2")
def ok_constant_banner():
    # ok: audit-py-flask-ssti-request-data
    return render_template_string(BANNER_TEMPLATE)


@app.route("/ok3")
def ok_literal_template_with_context():
    # ok: audit-py-flask-ssti-request-data
    return render_template_string("<p>{{ q }}</p>", q=request.args.get("q"))
