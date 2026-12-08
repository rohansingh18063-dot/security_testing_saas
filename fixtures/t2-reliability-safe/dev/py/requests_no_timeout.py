import requests


def fetch_profile(uid):
    r = requests.get(f"https://api.example.com/users/{uid}", timeout=(3, 10))
    return r.json()
