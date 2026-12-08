import requests


def pull(urls):
    s = requests.Session()
    return [s.get(u, timeout=10).text for u in urls]
