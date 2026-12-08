from flask import current_app, jsonify


def handle(e):
    current_app.logger.exception('unhandled error')
    return jsonify(error='internal error'), 500
