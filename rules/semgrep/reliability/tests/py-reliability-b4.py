# Test cases for ../py-reliability-b4.yml. Fake data only. Each annotation applies to the line below it.
import time
import requests


def no_timeout(url):
    # ruleid: t2-py-rel-timeout-none
    return requests.get(url, timeout=None)


def finite_timeout(url):
    # ok: t2-py-rel-timeout-none
    return requests.get(url, timeout=8)


def retry_forever(url):
    # ruleid: t2-py-rel-unbounded-retry
    while True:
        try:
            return requests.get(url, timeout=3)
        except requests.RequestException:
            time.sleep(1)


def retry_bounded(url):
    attempts = 0
    # ok: t2-py-rel-unbounded-retry
    while True:
        try:
            return requests.get(url, timeout=3)
        except requests.RequestException:
            attempts += 1
            if attempts >= 5:
                raise
