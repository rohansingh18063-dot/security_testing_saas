import contextlib
import os


def cleanup(path):
    with contextlib.suppress(FileNotFoundError):
        os.remove(path)
