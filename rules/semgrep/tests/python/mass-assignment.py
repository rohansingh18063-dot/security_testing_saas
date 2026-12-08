# Test file for audit-py-mass-assignment-request-data.
from flask import Flask, request

app = Flask(__name__)
ALLOWED = {"name", "bio"}


class User:
    def __init__(self, **kw):
        self.__dict__.update(kw)


@app.route("/register", methods=["POST"])
def register():
    # ruleid: audit-py-mass-assignment-request-data
    user = User(**request.json)
    return user.name


@app.route("/register2", methods=["POST"])
def register2():
    data = request.get_json()
    # ruleid: audit-py-mass-assignment-request-data
    return User(**data)


@app.route("/update", methods=["POST"])
def update(current_user):
    for key, value in request.json.items():
        # ruleid: audit-py-mass-assignment-request-data
        setattr(current_user, key, value)
    return "ok"


@app.route("/django-style", methods=["POST"])
def create_obj(Item):
    # ruleid: audit-py-mass-assignment-request-data
    return Item.objects.create(**request.json)


# ---- look-alikes that must not match ----


@app.route("/register-safe", methods=["POST"])
def register_safe():
    # ok: audit-py-mass-assignment-request-data
    user = User(name=request.json["name"], bio=request.json.get("bio"))
    return user.name


@app.route("/register-allowlist", methods=["POST"])
def register_allowlist():
    data = {k: v for k, v in request.json.items() if k in ALLOWED}
    # ok: audit-py-mass-assignment-request-data
    return User(**data)


@app.route("/echo", methods=["POST"])
def echo(jsonify):
    # ok: audit-py-mass-assignment-request-data
    return jsonify(**request.json)


@app.route("/fixed-attrs")
def fixed_attrs(obj):
    # ok: audit-py-mass-assignment-request-data
    setattr(obj, "visited", request.args.get("v"))
    return "ok"
