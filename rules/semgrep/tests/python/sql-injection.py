# Test file for audit-py-sql-injection-formatted. Annotation lines precede the line that must (or must not) match.
# Taint findings are reported on the execute() line.
import sqlite3
from flask import request

NOTE_COLUMNS = "id, title, body"
LIST_NOTES_SQL = "SELECT " + NOTE_COLUMNS + " FROM notes WHERE owner = ? ORDER BY id"


def vuln_fstring_variable(conn, owner, term):
    query = f"SELECT id FROM notes WHERE owner = '{owner}' AND title LIKE '%{term}%'"
    # ruleid: audit-py-sql-injection-formatted
    rows = conn.execute(query).fetchall()
    return rows


def vuln_fstring_direct(cur, name):
    # ruleid: audit-py-sql-injection-formatted
    cur.execute(f"SELECT * FROM users WHERE name = '{name}'")


def vuln_format(cur, name):
    q = "SELECT * FROM users WHERE name = '{}'".format(name)
    # ruleid: audit-py-sql-injection-formatted
    cur.execute(q)


def vuln_percent(cur, name):
    # ruleid: audit-py-sql-injection-formatted
    cur.execute("SELECT * FROM users WHERE name = '%s'" % name)


def vuln_concat(cur, name):
    # ruleid: audit-py-sql-injection-formatted
    cur.execute("SELECT * FROM users WHERE name = '" + name + "'")


# ---- look-alikes that must not match ----

def ok_constant_sql(conn, owner):
    # ok: audit-py-sql-injection-formatted
    return conn.execute("SELECT id FROM notes WHERE owner = ?", (owner,)).fetchall()


def ok_constant_module_sql(conn, owner):
    # SQL text assembled from constants at module level; only the bound value varies.
    # ok: audit-py-sql-injection-formatted
    return conn.execute(LIST_NOTES_SQL, (owner,)).fetchall()


def ok_fstring_only_as_bound_value(conn, owner, term):
    # f-string builds the LIKE parameter value, not the SQL text.
    # ok: audit-py-sql-injection-formatted
    return conn.execute(
        "SELECT id, title, body FROM notes WHERE owner = ? AND title LIKE ?",
        (owner, f"%{term}%"),
    ).fetchall()


def ok_implicit_literal_concat(conn):
    # ok: audit-py-sql-injection-formatted
    conn.execute(
        "CREATE TABLE IF NOT EXISTS notes "
        "(id INTEGER PRIMARY KEY, owner TEXT)"
    )
