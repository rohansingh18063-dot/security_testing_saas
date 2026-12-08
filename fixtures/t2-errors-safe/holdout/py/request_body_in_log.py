import logging
from flask import request

log = logging.getLogger(__name__)


def audit():
    log.info("payload bytes=%s", request.content_length)
