from flask import jsonify, request


def parse_quantity():
    try:
        return jsonify(qty=int(request.args['qty']))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
