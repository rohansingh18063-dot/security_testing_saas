from flask import make_response


def start_session(token):
    resp = make_response('ok')
    resp.set_cookie('session', token)
    return resp
