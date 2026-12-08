import logging
from flask import jsonify
from services import run_report

log = logging.getLogger(__name__)


def report():
    try:
        return jsonify(run_report())
    except Exception:
        log.exception('report failed')
        return jsonify({"error": "internal error"}), 500
