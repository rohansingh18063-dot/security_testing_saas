import logging

log = logging.getLogger(__name__)


def refresh(cache, key):
    try:
        cache.touch(key)
    except Exception:
        log.exception('touch failed')
