# Test file for audit-py-nosql-injection-request-json and audit-py-nosql-where-nonconstant.
from flask import Flask, jsonify, request
from pymongo import MongoClient

app = Flask(__name__)
db = MongoClient().app


@app.route("/login", methods=["POST"])
def login():
    body = request.get_json()
    # ruleid: audit-py-nosql-injection-request-json
    user = db.users.find_one({"name": body["name"], "pw": body["pw"]})
    return jsonify(bool(user))


@app.route("/search", methods=["POST"])
def search():
    # ruleid: audit-py-nosql-injection-request-json
    return jsonify(list(db.items.find(request.json)))


def build_filter(data):
    return {"owner": data.get("owner")}


@app.route("/mine", methods=["POST"])
def mine():
    flt = build_filter(request.get_json())
    # ruleid: audit-py-nosql-injection-request-json
    db.items.delete_many(flt)
    return "ok"


def where_dynamic(expr):
    # ruleid: audit-py-nosql-where-nonconstant
    return db.items.find({"$where": "this.n > " + expr})


# ---- look-alikes that must not match ----


@app.route("/login-safe", methods=["POST"])
def login_safe():
    body = request.get_json()
    # ok: audit-py-nosql-injection-request-json
    user = db.users.find_one({"name": str(body["name"]), "pw": str(body["pw"])})
    return jsonify(bool(user))


@app.route("/args", methods=["GET"])
def from_query_string():
    # ok: audit-py-nosql-injection-request-json
    return jsonify(list(db.items.find({"tag": request.args.get("tag")})))


def where_constant():
    # ok: audit-py-nosql-where-nonconstant
    return db.items.find({"$where": "this.a > this.b"})
