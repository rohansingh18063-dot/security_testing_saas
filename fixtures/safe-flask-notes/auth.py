"""Registration and login routes."""
import bcrypt
from flask import Blueprint, request, session, redirect

from db import get_conn

bp = Blueprint("auth", __name__)


def hash_password(password):
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt())


def verify_password(password, pw_hash):
    return bcrypt.checkpw(password.encode(), pw_hash)


@bp.route("/register", methods=["POST"])
def register():
    name = request.form["name"]
    conn = get_conn()
    conn.execute(
        "INSERT INTO users (name, pw_hash) VALUES (?, ?)",
        (name, hash_password(request.form["password"])),
    )
    conn.commit()
    conn.close()
    return redirect("/")


@bp.route("/login", methods=["POST"])
def login():
    name = request.form["name"]
    conn = get_conn()
    row = conn.execute("SELECT pw_hash FROM users WHERE name = ?", (name,)).fetchone()
    conn.close()
    if row and verify_password(request.form["password"], row["pw_hash"]):
        session["user"] = name
        return redirect("/")
    return "invalid credentials", 401
