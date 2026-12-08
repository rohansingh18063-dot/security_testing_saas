from urllib.request import urlopen


def head(url):
    return urlopen(url).status
