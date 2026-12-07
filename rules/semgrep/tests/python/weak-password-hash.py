# Test file for audit-py-weak-hash-password.
import hashlib


def hash_password(password):
    # ruleid: audit-py-weak-hash-password
    return hashlib.md5(password.encode()).hexdigest()


def store_credentials(raw):
    # ruleid: audit-py-weak-hash-password
    return hashlib.sha1(raw.password.encode()).hexdigest()


def check_pwd(pwd_value):
    # ruleid: audit-py-weak-hash-password
    return hashlib.md5(pwd_value).hexdigest()


# ---- look-alikes that must not match ----

def file_checksum(data):
    # MD5 as a non-security file checksum is out of scope for this rule.
    # ok: audit-py-weak-hash-password
    return hashlib.md5(data).hexdigest()


def ok_strong_password_hash(password, salt):
    # ok: audit-py-weak-hash-password
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)


def ok_sha256_etag(body):
    # ok: audit-py-weak-hash-password
    return hashlib.sha256(body).hexdigest()
