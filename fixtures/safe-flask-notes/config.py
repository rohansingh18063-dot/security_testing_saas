"""Application configuration. Secrets come from the environment only."""
import os

SECRET_KEY = os.environ["SESSION_SECRET"]
DATABASE_PATH = os.environ.get("NOTES_DB", "notes.db")
DEBUG = False

# "debug" here is only a logging level name, not Flask debug mode.
LOG_LEVELS = ("debug", "info", "warning", "error")
LOG_LEVEL = os.environ.get("LOG_LEVEL", "info")
