from urllib.request import urlopen


def head(url):
    return urlopen(url, timeout=5).status
