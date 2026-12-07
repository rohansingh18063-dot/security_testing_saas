# Test file for audit-py-flask-debug-enabled.
import logging
import os

from flask import Flask

import config

app = Flask(__name__)

if __name__ == "__main__":
    # ruleid: audit-py-flask-debug-enabled
    app.run(host="0.0.0.0", port=5000, debug=True)

# ruleid: audit-py-flask-debug-enabled
app.debug = True

# ruleid: audit-py-flask-debug-enabled
app.config["DEBUG"] = True

# ---- look-alikes that must not match ----

# "debug" here is only a logging level name, not Flask debug mode.
LOG_LEVELS = ("debug", "info", "warning", "error")
# ok: audit-py-flask-debug-enabled
logging.getLogger("app").setLevel(logging.DEBUG)

if __name__ == "__main__":
    # ok: audit-py-flask-debug-enabled
    app.run(host="127.0.0.1", port=5000, debug=config.DEBUG)
    # ok: audit-py-flask-debug-enabled
    app.run(host="127.0.0.1", port=5000, debug=False)
    # ok: audit-py-flask-debug-enabled
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1")

# ok: audit-py-flask-debug-enabled
app.config["LOG_LEVEL"] = "debug"
