# Test cases for ../py-auth.yml. Fake data only. Each annotation applies to the line below it.
import jwt
from flask import Flask
from flask_login import login_required
from rest_framework.decorators import permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated

app = Flask(__name__)
KEY = "from-env-in-real-code"


def no_verify(token):
    # ruleid: t2-py-auth-jwt-no-verify
    return jwt.decode(token, options={"verify_signature": False})


def no_verify_legacy(token):
    # ruleid: t2-py-auth-jwt-no-verify
    return jwt.decode(token, KEY, verify=False)


def verified(token):
    # ok: t2-py-auth-jwt-no-verify
    return jwt.decode(token, KEY, algorithms=["HS256"])


def alg_none(token):
    # ruleid: t2-py-auth-jwt-alg-none
    return jwt.decode(token, KEY, algorithms=["HS256", "none"])


def alg_pinned(token):
    # ok: t2-py-auth-jwt-alg-none
    return jwt.decode(token, KEY, algorithms=["HS256", "RS256"])


# ruleid: t2-py-auth-insecure-session-cookie
app.config["SESSION_COOKIE_SECURE"] = False

# ruleid: t2-py-auth-insecure-session-cookie
SESSION_COOKIE_HTTPONLY = False

# ok: t2-py-auth-insecure-session-cookie
app.config["SESSION_COOKIE_SECURE"] = True


# ruleid: t2-py-auth-flask-route-no-login
@app.route("/orders", methods=["POST"])
def create_order():
    return "ok"


# ruleid: t2-py-auth-flask-route-no-login
@app.route("/orders/<int:oid>", methods=["GET", "DELETE"])
def delete_order(oid):
    return "ok"


# ok: t2-py-auth-flask-route-no-login
@app.route("/orders-safe", methods=["POST"])
@login_required
def create_order_safe():
    return "ok"


# ok: t2-py-auth-flask-route-no-login
@app.route("/login", methods=["POST"])
def login():
    return "ok"


# ok: t2-py-auth-flask-route-no-login
@app.route("/orders-list", methods=["GET"])
def list_orders():
    return "ok"


# ruleid: t2-py-auth-drf-allowany
@permission_classes([AllowAny])
def open_view(request):
    return None


# ok: t2-py-auth-drf-allowany
@permission_classes([IsAuthenticated])
def closed_view(request):
    return None
