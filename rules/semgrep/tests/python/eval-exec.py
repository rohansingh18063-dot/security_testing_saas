# Test file for audit-py-eval-exec-nonconstant.
import ast
import json

from flask import request


def calc():
    # ruleid: audit-py-eval-exec-nonconstant
    return str(eval(request.form["expr"]))


def run_code():
    # ruleid: audit-py-eval-exec-nonconstant
    exec(request.get_data(as_text=True))


def aliased(expr):
    # ruleid: audit-py-eval-exec-nonconstant
    runner = eval
    return runner(expr)


def with_globals(expr):
    # ruleid: audit-py-eval-exec-nonconstant
    return eval(expr, {"__builtins__": {}}, {})


# ---- look-alikes that must not match ----


def parse_literal(text):
    # ok: audit-py-eval-exec-nonconstant
    return ast.literal_eval(text)


def parse_json(text):
    # ok: audit-py-eval-exec-nonconstant
    return json.loads(text)


def constant_eval():
    # ok: audit-py-eval-exec-nonconstant
    return eval("1 + 1")
