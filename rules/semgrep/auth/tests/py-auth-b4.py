# Test cases for ../py-auth-b4.yml. Fake data only. Each annotation applies to the line below it.
import jwt
from flask import request
from flask_login import current_user


def read_item(item_id):
    # ruleid: t2-py-auth-idor-shaped-lookup
    item = Item.query.get_or_404(item_id)
    return item


def read_own_item(item_id):
    # ok: t2-py-auth-idor-shaped-lookup
    item = Item.query.get_or_404(item_id)
    if item.user_id != current_user.id:
        return None
    return item


def sign(uid):
    # ruleid: t2-py-auth-jwt-hardcoded-secret
    return jwt.encode({"sub": uid}, "hunter2-hunter2", algorithm="HS256")


def read(token, key):
    # ok: t2-py-auth-jwt-hardcoded-secret
    return jwt.decode(token, key, algorithms=["HS256"])


def cookies(resp, value):
    # ruleid: t2-py-auth-cookie-missing-flags
    resp.set_cookie("session_id", value)
    # ruleid: t2-py-auth-cookie-missing-flags
    resp.set_cookie("auth", value, httponly=True)
    # ok: t2-py-auth-cookie-missing-flags
    resp.set_cookie("session_id", value, httponly=True, secure=True)
    # ok: t2-py-auth-cookie-missing-flags
    resp.set_cookie("theme", "dark")


def who():
    # ruleid: t2-py-auth-client-supplied-role
    role = request.json.get("role")
    # ruleid: t2-py-auth-client-supplied-role
    flag = request.headers.get("X-Role")
    # ok: t2-py-auth-client-supplied-role
    name = request.json.get("name")
    return role, flag, name


def login(password, other):
    # ruleid: t2-py-auth-default-credentials
    if password == "letmein1":
        return True
    # ok: t2-py-auth-default-credentials
    if password == other:
        return True
    return False
