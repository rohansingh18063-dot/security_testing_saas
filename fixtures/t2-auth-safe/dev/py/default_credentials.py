from flask import request, jsonify
from werkzeug.security import check_password_hash
from models import User


def login():
    username = request.form['username']
    password = request.form['password']
    user = User.query.filter_by(username=username).first()
    if user and check_password_hash(user.pw_hash, password):
        return jsonify(token='x')
    return jsonify(error='denied'), 401
