# Test file for audit-py-xxe-unsafe-parser and audit-py-xxe-lxml-default-parser-request-data.
import xml.sax
import xml.sax.handler

import defusedxml.ElementTree as DET
from flask import request
from lxml import etree


def bad_parser():
    # ruleid: audit-py-xxe-unsafe-parser
    return etree.XMLParser(resolve_entities=True, load_dtd=True)


def bad_network():
    # ruleid: audit-py-xxe-unsafe-parser
    return etree.XMLParser(no_network=False)


def bad_sax():
    parser = xml.sax.make_parser()
    # ruleid: audit-py-xxe-unsafe-parser
    parser.setFeature(xml.sax.handler.feature_external_ges, True)
    return parser


def default_parser():
    body = request.get_data()
    # ruleid: audit-py-xxe-lxml-default-parser-request-data
    return etree.fromstring(body)


def default_parser_direct():
    # ruleid: audit-py-xxe-lxml-default-parser-request-data
    return etree.XML(request.data)


# ---- look-alikes that must not match ----


def safe_parser():
    # ok: audit-py-xxe-unsafe-parser
    return etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)


def safe_with_parser():
    parser = etree.XMLParser(resolve_entities=False)
    # ok: audit-py-xxe-lxml-default-parser-request-data
    return etree.fromstring(request.data, parser)


def safe_defused():
    # ok: audit-py-xxe-lxml-default-parser-request-data
    return DET.fromstring(request.data)


def safe_sax():
    parser = xml.sax.make_parser()
    # ok: audit-py-xxe-unsafe-parser
    parser.setFeature(xml.sax.handler.feature_external_ges, False)
    return parser


def constant_document():
    # ok: audit-py-xxe-lxml-default-parser-request-data
    return etree.fromstring(b"<a><b/></a>")
