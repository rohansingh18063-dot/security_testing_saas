import requests


def download(url):
    return requests.get(url, timeout=None).content
