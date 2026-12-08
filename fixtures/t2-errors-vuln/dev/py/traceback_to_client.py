import traceback
from flask import jsonify


def handle(e):
    return jsonify(error=str(e), trace=traceback.format_exc()), 500
