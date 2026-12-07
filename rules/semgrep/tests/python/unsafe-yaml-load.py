# Test file for audit-py-unsafe-yaml-load.
import yaml


def vuln_no_loader(text):
    # ruleid: audit-py-unsafe-yaml-load
    return yaml.load(text)


def vuln_loader_kw(text):
    # ruleid: audit-py-unsafe-yaml-load
    return yaml.load(text, Loader=yaml.Loader)


def vuln_unsafe_loader(text):
    # ruleid: audit-py-unsafe-yaml-load
    return yaml.load(text, Loader=yaml.UnsafeLoader)


def vuln_load_all(stream):
    # ruleid: audit-py-unsafe-yaml-load
    return list(yaml.load_all(stream))


def vuln_unsafe_load(text):
    # ruleid: audit-py-unsafe-yaml-load
    return yaml.unsafe_load(text)


# ---- look-alikes that must not match ----

def ok_safe_load(text):
    # ok: audit-py-unsafe-yaml-load
    return yaml.safe_load(text)


def ok_safe_loader(text):
    # ok: audit-py-unsafe-yaml-load
    return yaml.load(text, Loader=yaml.SafeLoader)


def ok_constant_document():
    # ok: audit-py-unsafe-yaml-load
    return yaml.load("a: 1", Loader=yaml.Loader)


def ok_dump(obj):
    # ok: audit-py-unsafe-yaml-load
    return yaml.dump(obj)
