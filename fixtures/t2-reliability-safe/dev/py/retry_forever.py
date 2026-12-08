import time
import requests


def get_when_up(url, attempts=5):
    for i in range(attempts):
        try:
            return requests.get(url, timeout=5)
        except requests.RequestException:
            time.sleep(2 ** i)
    raise RuntimeError('service unavailable')
