# Test cases for ../py-errors.yml. Fake data only. Each annotation applies to the line below it.
import logging
import traceback

from flask import jsonify

logger = logging.getLogger(__name__)


def swallow_bare():
    # ruleid: t2-py-errors-except-pass
    try:
        int("x")
    except:
        pass


def swallow_typed():
    # ruleid: t2-py-errors-except-pass
    try:
        int("x")
    except ValueError as exc:
        pass


def handled():
    # ok: t2-py-errors-except-pass
    try:
        int("x")
    except ValueError:
        logger.warning("bad number")


def tb_plain():
    try:
        int("x")
    except Exception:
        # ruleid: t2-py-errors-traceback-to-client
        return traceback.format_exc()


def tb_json():
    try:
        int("x")
    except Exception:
        # ruleid: t2-py-errors-traceback-to-client
        return jsonify({"error": traceback.format_exc()})


def tb_logged_only():
    try:
        int("x")
    except Exception:
        logger.error(traceback.format_exc())
        # ok: t2-py-errors-traceback-to-client
        return jsonify({"error": "internal error"}), 500


def log_secret(password, api_key, user):
    # ruleid: t2-py-errors-secret-in-log
    logger.info("login", password)
    # ruleid: t2-py-errors-secret-in-log
    logging.debug(f"calling vendor with {api_key}")
    # ruleid: t2-py-errors-secret-in-log
    print(password)
    # ok: t2-py-errors-secret-in-log
    logger.info("user logged in", user.id)
    # ok: t2-py-errors-secret-in-log
    logger.info("password reset email sent")


def traceback_in_tuple_response():
    try:
        work()
    except Exception:
        # ruleid: t2-py-errors-traceback-to-client
        return jsonify(error="x", trace=traceback.format_exc()), 500
