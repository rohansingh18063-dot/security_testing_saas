import logging

log = logging.getLogger(__name__)


def login(name, password):
    log.info("login for %s", name)
