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




@bp.route('/calc-safe', methods=['POST'])
def calc_safe():
    return str(ast.literal_eval(request.form['expr']))




@bp.route('/calc-table', methods=['POST'])
def calc_table():
    f = OPS.get(request.form['op'])
    return str(f(1, 2)) if f else 'bad'




def init_defaults():
    exec("DEFAULTS = {'a': 1}")
