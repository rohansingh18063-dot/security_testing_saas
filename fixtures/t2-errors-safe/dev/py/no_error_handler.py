from flask import Flask, jsonify

app = Flask(__name__)


@app.errorhandler(Exception)
def on_error(e):
    return jsonify(error='internal error'), 500


@app.route('/health')
def health():
    return jsonify(ok=True)
