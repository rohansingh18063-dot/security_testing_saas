import requests

TIMEOUT_S = 15


def download(url):
    return requests.get(url, timeout=TIMEOUT_S).content
