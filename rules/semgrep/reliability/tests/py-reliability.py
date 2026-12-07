# Test cases for ../py-reliability.yml. Fake data only. Each annotation applies to the line below it.
import subprocess
import urllib.request

import requests
import stripe


def no_timeout():
    # ruleid: t2-py-rel-requests-no-timeout
    return requests.get("https://api.example.test/data")


def no_timeout_post(body):
    # ruleid: t2-py-rel-requests-no-timeout
    return requests.post("https://api.example.test/data", json=body)


def with_timeout():
    # ok: t2-py-rel-requests-no-timeout
    return requests.get("https://api.example.test/data", timeout=(3, 10))


def urlopen_no_timeout():
    # ruleid: t2-py-rel-urlopen-no-timeout
    return urllib.request.urlopen("https://api.example.test/data")


def urlopen_timeout():
    # ok: t2-py-rel-urlopen-no-timeout
    return urllib.request.urlopen("https://api.example.test/data", timeout=5)


def charge(amount):
    # ruleid: t2-py-rel-stripe-no-idempotency-key
    return stripe.PaymentIntent.create(amount=amount, currency="usd")


def charge_safe(amount, order_id):
    # ok: t2-py-rel-stripe-no-idempotency-key
    return stripe.PaymentIntent.create(amount=amount, currency="usd", idempotency_key=f"order-{order_id}")


def spin(queue):
    # ruleid: t2-py-rel-while-true-no-exit
    while True:
        queue.poll()


def bounded(queue):
    # ok: t2-py-rel-while-true-no-exit
    while True:
        job = queue.next()
        if job is None:
            break


def run_no_timeout():
    # ruleid: t2-py-rel-subprocess-no-timeout
    return subprocess.run(["echo", "hi"], check=True)


def run_timeout():
    # ok: t2-py-rel-subprocess-no-timeout
    return subprocess.run(["echo", "hi"], check=True, timeout=10)
