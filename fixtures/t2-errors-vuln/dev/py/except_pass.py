def refresh(cache, key):
    try:
        cache.touch(key)
    except Exception:
        pass
