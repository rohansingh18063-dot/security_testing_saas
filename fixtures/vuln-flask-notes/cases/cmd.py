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




@bp.route('/ping')
def ping():
    return os.popen('ping -c 1 ' + request.args['host']).read()




@bp.route('/convert')
def convert():
    subprocess.run(f"convert {request.args['f']} out.png", shell=True)
    return 'ok'




def sh(cmd):
    return subprocess.check_output(cmd, shell=True)


@bp.route('/dns')
def dns():
    return sh('dig ' + request.args.get('d', ''))
