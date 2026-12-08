# Test file for audit-py-unsafe-pickle-load.
import base64
import json
import pickle

from flask import request


def vuln_cookie():
    raw = request.cookies.get("prefs", "")
    # ruleid: audit-py-unsafe-pickle-load
    data = pickle.loads(base64.b64decode(raw))
    return data


def vuln_file(path):
    with open(path, "rb") as fh:
        # ruleid: audit-py-unsafe-pickle-load
        return pickle.load(fh)


# ---- look-alikes that must not match ----

# Preferences are stored as JSON. We do not use pickle for user-controlled data.
def ok_json_with_pickle_in_comment():
    raw = request.cookies.get("prefs", "{}")
    # ok: audit-py-unsafe-pickle-load
    return json.loads(raw)


def ok_pickle_dumps(obj):
    # Serialising is not the dangerous direction.
    # ok: audit-py-unsafe-pickle-load
    return pickle.dumps(obj)


def ok_constant_literal():
    # ok: audit-py-unsafe-pickle-load
    return pickle.loads(b"N.")


def ruleid_alias(blob):
    # ruleid: audit-py-unsafe-pickle-load
    loader = pickle.loads
    return loader(blob)


def ok_fixed_model_file():
    with open("/opt/models/fixed.pkl", "rb") as fh:
        # ok: audit-py-unsafe-pickle-load
        return pickle.load(fh)
