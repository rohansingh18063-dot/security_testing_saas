# Test cases for ../py-errors-b4.yml. Fake data only. Each annotation applies to the line below it.
from flask import Flask, jsonify

# ruleid: t2-py-errors-missing-error-handler
bare = Flask("bare")
# ok: t2-py-errors-missing-error-handler
guarded = Flask("guarded")


@guarded.errorhandler(Exception)
def on_error(e):
    return jsonify(error="x"), 500


def run(job):
    try:
        return job()
    except Exception as e:
        # ruleid: t2-py-errors-exception-to-client
        return jsonify(error=str(e)), 500


def parse(raw):
    try:
        return int(raw)
    except ValueError as e:
        # ok: t2-py-errors-exception-to-client
        return jsonify(error=str(e)), 400


def run_safely(job):
    try:
        return job()
    except Exception:
        # ok: t2-py-errors-exception-to-client
        return jsonify(error="internal error"), 500
