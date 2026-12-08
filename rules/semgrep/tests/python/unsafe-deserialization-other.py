# Test file for audit-py-unsafe-deserialization-other.
import marshal
import shelve

import json

import dill
import jsonpickle
import pandas as pd
from flask import request


def load_code(blob):
    # ruleid: audit-py-unsafe-deserialization-other
    return marshal.loads(blob)


def restore():
    # ruleid: audit-py-unsafe-deserialization-other
    return jsonpickle.decode(request.data)


def open_shelf(name):
    # ruleid: audit-py-unsafe-deserialization-other
    return shelve.open(name)


def frame(path):
    # ruleid: audit-py-unsafe-deserialization-other
    return pd.read_pickle(path)


def from_dill(fh):
    # ruleid: audit-py-unsafe-deserialization-other
    return dill.load(fh)


# ---- look-alikes that must not match ----


def fixed_shelf():
    # ok: audit-py-unsafe-deserialization-other
    return shelve.open("/var/lib/app/cache")


def plain_json(text):
    # ok: audit-py-unsafe-deserialization-other
    return json.loads(text)
