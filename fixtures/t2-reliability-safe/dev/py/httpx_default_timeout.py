import httpx


def status(url):
    return httpx.get(url).status_code
