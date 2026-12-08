from flask import Flask, request, jsonify

app = Flask(__name__)


@app.post('/notes')
def create_note():
    data = request.get_json()
    return jsonify(id=1, title=data['title']), 201
