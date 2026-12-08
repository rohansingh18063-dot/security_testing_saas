# Test file for audit-py-csrf-protection-disabled.
from django.views.decorators.csrf import csrf_exempt
from flask import Blueprint
from flask_wtf.csrf import CSRFProtect

bp = Blueprint("x", __name__)
csrf = CSRFProtect()


# ruleid: audit-py-csrf-protection-disabled
@csrf_exempt
def django_view(request):
    return None


@bp.route("/a", methods=["POST"])
# ruleid: audit-py-csrf-protection-disabled
@csrf.exempt
def flask_view():
    return "ok"


def configure(app):
    # ruleid: audit-py-csrf-protection-disabled
    app.config["WTF_CSRF_ENABLED"] = False


# ---- look-alikes that must not match ----


@bp.route("/b", methods=["POST"])
def protected_view():
    return "ok"


def configure_on(app):
    # ok: audit-py-csrf-protection-disabled
    app.config["WTF_CSRF_ENABLED"] = True
    csrf.init_app(app)
