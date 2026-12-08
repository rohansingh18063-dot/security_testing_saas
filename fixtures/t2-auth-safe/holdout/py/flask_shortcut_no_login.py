from flask import Flask, request, jsonify
from flask_login import login_required

app = Flask(__name__)


@app.post('/notes')
@login_required
def create_note():
    data = request.get_json()
    return jsonify(id=1, title=data['title']), 201
