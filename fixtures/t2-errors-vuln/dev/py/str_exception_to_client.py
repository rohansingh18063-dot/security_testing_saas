from flask import jsonify
from services import run_report


def report():
    try:
        return jsonify(run_report())
    except Exception as e:
        return jsonify({"error": str(e)}), 500
