import requests


def pull(urls):
    s = requests.Session()
    return [s.get(u).text for u in urls]
