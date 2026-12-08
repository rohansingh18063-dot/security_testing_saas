# Test file for audit-py-tls-verification-disabled.
import ssl

import httpx
import requests


def req_get(url):
    # ruleid: audit-py-tls-verification-disabled
    return requests.get(url, verify=False)


def req_post(url, data):
    # ruleid: audit-py-tls-verification-disabled
    return requests.post(url, data=data, timeout=5, verify=False)


def session_off():
    s = requests.Session()
    # ruleid: audit-py-tls-verification-disabled
    s.verify = False
    return s


def httpx_client():
    # ruleid: audit-py-tls-verification-disabled
    return httpx.Client(verify=False)


def unverified_ctx():
    # ruleid: audit-py-tls-verification-disabled
    return ssl._create_unverified_context()


def cert_none():
    ctx = ssl.create_default_context()
    # ruleid: audit-py-tls-verification-disabled
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def no_hostname():
    ctx = ssl.create_default_context()
    # ruleid: audit-py-tls-verification-disabled
    ctx.check_hostname = False
    return ctx


# ---- look-alikes that must not match ----


def verified(url):
    # ok: audit-py-tls-verification-disabled
    return requests.get(url, verify=True)


def private_ca(url):
    # ok: audit-py-tls-verification-disabled
    return requests.get(url, verify="/etc/ssl/private-ca.pem")


def strict_ctx():
    ctx = ssl.create_default_context()
    # ok: audit-py-tls-verification-disabled
    ctx.check_hostname = True
    # ok: audit-py-tls-verification-disabled
    ctx.verify_mode = ssl.CERT_REQUIRED
    return ctx
