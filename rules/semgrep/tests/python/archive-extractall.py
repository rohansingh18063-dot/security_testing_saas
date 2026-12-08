# Test file for audit-py-tarfile-extractall-unfiltered.
import tarfile


def unpack(path, dest):
    with tarfile.open(path) as tf:
        # ruleid: audit-py-tarfile-extractall-unfiltered
        tf.extractall(dest)


def unpack_member(path, dest, name):
    tf = tarfile.open(path)
    # ruleid: audit-py-tarfile-extractall-unfiltered
    tf.extract(name, dest)


# ---- look-alikes that must not match ----


def unpack_filtered(path, dest):
    with tarfile.open(path) as tf:
        # ok: audit-py-tarfile-extractall-unfiltered
        tf.extractall(dest, filter="data")


def list_only(path):
    with tarfile.open(path) as tf:
        # ok: audit-py-tarfile-extractall-unfiltered
        return tf.getnames()
