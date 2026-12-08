import contextlib
import os


def cleanup(path):
    with contextlib.suppress(Exception):
        os.remove(path)
