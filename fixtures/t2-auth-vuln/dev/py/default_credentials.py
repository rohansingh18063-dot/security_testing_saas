from flask import request, jsonify


def login():
    username = request.form['username']
    password = request.form['password']
    if username == 'admin' and password == 'admin':
        return jsonify(token='x')
    return jsonify(error='denied'), 401
