import os
import json
import time
import ssl
import base64
import random
import string
import shlex
import hashlib
import pickle
import ast
import subprocess
import urllib.request
from urllib.parse import urlparse
import xml.sax
import requests
import jwt
import yaml
from lxml import etree
from defusedxml.ElementTree import fromstring as defused_fromstring
from Crypto.Cipher import AES
from cryptography.fernet import Fernet
import secrets
from markupsafe import Markup, escape
from werkzeug.security import generate_password_hash
from flask import (Blueprint, request, session, redirect, url_for, abort, jsonify, send_file,
                   send_from_directory, render_template, render_template_string, make_response, Response)

bp = Blueprint('cases', __name__)
BASE = '/srv/notes'




@bp.route('/import', methods=['POST'])
def import_xml():
    parser = etree.XMLParser(resolve_entities=True, load_dtd=True)
    tree = etree.fromstring(request.data, parser)
    return tree.findtext('title')




@bp.route('/import-sax', methods=['POST'])
def import_sax():
    xml.sax.make_parser().setFeature(xml.sax.handler.feature_external_ges, True)
    return 'ok'
