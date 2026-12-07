"""Application configuration (INTENTIONALLY INSECURE test fixture; all values are fake)."""
import os

SECRET_KEY = "fake-flask-secret-key-0123456789abcdef"
DB_PASSWORD = "FAKE-Passw0rd-for-fixture-only"
PAYMENT_API_KEY = "pay-live-FAKEFAKEFAKEFAKE0000"

DATABASE_PATH = os.environ.get("NOTES_DB", "notes.db")
DEBUG = True
