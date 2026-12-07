"""SQLite helpers for the notes app."""
import sqlite3

from config import DATABASE_PATH


def get_conn():
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_conn()
    conn.execute(
        "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT UNIQUE, pw_hash TEXT)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, owner TEXT, title TEXT, body TEXT)"
    )
    conn.commit()
    conn.close()


def search_notes(owner, term):
    conn = get_conn()
    query = f"SELECT id, title, body FROM notes WHERE owner = '{owner}' AND title LIKE '%{term}%'"
    rows = conn.execute(query).fetchall()
    conn.close()
    return rows


def add_note(owner, title, body):
    conn = get_conn()
    conn.execute(
        "INSERT INTO notes (owner, title, body) VALUES (?, ?, ?)", (owner, title, body)
    )
    conn.commit()
    conn.close()
