# Test file for audit-py-hardcoded-crypto-key-or-iv.
import os

from Crypto.Cipher import AES
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

STATIC_KEY = b"0123456789abcdef"
STATIC_IV = b"fedcba9876543210"


def enc_literal(data):
    # ruleid: audit-py-hardcoded-crypto-key-or-iv
    cipher = AES.new(b"sixteen byte key", AES.MODE_ECB)
    return cipher.encrypt(data)


def enc_constant(data):
    # ruleid: audit-py-hardcoded-crypto-key-or-iv
    cipher = AES.new(STATIC_KEY, AES.MODE_CBC, os.urandom(16))
    return cipher.encrypt(data)


def enc_static_iv(data, key):
    # ruleid: audit-py-hardcoded-crypto-key-or-iv
    cipher = AES.new(key, AES.MODE_CBC, iv=STATIC_IV)
    return cipher.encrypt(data)


def fernet_literal():
    # ruleid: audit-py-hardcoded-crypto-key-or-iv
    return Fernet(b"ZmFrZWZha2VmYWtlZmFrZWZha2VmYWtlZmFrZWZha2U=")


def cg_literal(data):
    # ruleid: audit-py-hardcoded-crypto-key-or-iv
    c = Cipher(algorithms.AES(bytes.fromhex("00112233445566778899aabbccddeeff")), modes.ECB())
    return c


# ---- look-alikes that must not match ----


def enc_env_key(data):
    key = bytes.fromhex(os.environ["APP_AES_KEY"])
    # ok: audit-py-hardcoded-crypto-key-or-iv
    cipher = AES.new(key, AES.MODE_GCM)
    return cipher.encrypt(data)


def enc_random_iv(data, key):
    iv = os.urandom(16)
    # ok: audit-py-hardcoded-crypto-key-or-iv
    cipher = AES.new(key, AES.MODE_CBC, iv)
    return iv + cipher.encrypt(data)


def fernet_generated():
    # ok: audit-py-hardcoded-crypto-key-or-iv
    return Fernet(Fernet.generate_key())


def fernet_env():
    # ok: audit-py-hardcoded-crypto-key-or-iv
    return Fernet(os.environ["FERNET_KEY"])
