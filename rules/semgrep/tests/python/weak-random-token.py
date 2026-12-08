# Test file for audit-py-weak-random-secret.
import random
import secrets
import string


def make_session_id():
    # ruleid: audit-py-weak-random-secret
    return "".join(random.choice(string.hexdigits) for _ in range(32))


def generate_password(n=12):
    # ruleid: audit-py-weak-random-secret
    return "".join(random.choices(string.ascii_letters + string.digits, k=n))


def new_otp():
    # ruleid: audit-py-weak-random-secret
    return str(random.randint(100000, 999999))


def build_key():
    api_key = hex(
        # ruleid: audit-py-weak-random-secret
        random.getrandbits(128)
    )
    return api_key


def assign_token():
    # ruleid: audit-py-weak-random-secret
    reset_token = random.random()
    return reset_token


# ---- look-alikes that must not match ----


def make_session_id_safe():
    # ok: audit-py-weak-random-secret
    return secrets.token_urlsafe(32)


def pick_tip(tips):
    # ok: audit-py-weak-random-secret
    return random.choice(tips)


def shuffle_cards(cards):
    deck = list(cards)
    # ok: audit-py-weak-random-secret
    random.shuffle(deck)
    return deck


def jitter_delay():
    # ok: audit-py-weak-random-secret
    delay = random.uniform(0.1, 0.5)
    return delay


def system_random_token():
    rng = random.SystemRandom()
    # ok: audit-py-weak-random-secret
    return "".join(rng.choice(string.ascii_letters) for _ in range(24))
