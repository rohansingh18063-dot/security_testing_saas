"""SQLite helpers for the notes app (parameterized queries only)."""
import sqlite3

from config import DATABASE_PATH

# Built from constants only; no user input is ever interpolated into SQL.
NOTE_COLUMNS = "id, title, body"
LIST_NOTES_SQL = "SELECT " + NOTE_COLUMNS + " FROM notes WHERE owner = ? ORDER BY id"


def get_conn():
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_conn()
    conn.execute(
        "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT UNIQUE, pw_hash BLOB)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, owner TEXT, title TEXT, body TEXT)"
    )
    conn.commit()
    conn.close()


def list_notes(owner):
    conn = get_conn()
    rows = conn.execute(LIST_NOTES_SQL, (owner,)).fetchall()
    conn.close()
    return rows


def search_notes(owner, term):
    conn = get_conn()
    rows = conn.execute(
        "SELECT id, title, body FROM notes WHERE owner = ? AND title LIKE ?",
        (owner, f"%{term}%"),
    ).fetchall()
    conn.close()
    return rows


def add_note(owner, title, body):
    conn = get_conn()
    conn.execute(
        "INSERT INTO notes (owner, title, body) VALUES (?, ?, ?)", (owner, title, body)
    )
    conn.commit()
    conn.close()
