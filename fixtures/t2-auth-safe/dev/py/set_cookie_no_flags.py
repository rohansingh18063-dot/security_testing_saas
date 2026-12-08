from flask import make_response


def start_session(token):
    resp = make_response('ok')
    resp.set_cookie('session', token, httponly=True, secure=True, samesite='Lax')
    return resp
