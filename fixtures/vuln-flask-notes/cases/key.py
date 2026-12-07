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




KEY = bytes.fromhex('00112233445566778899aabbccddeeff')
IV = bytes.fromhex('000102030405060708090a0b0c0d0e0f')


def encrypt(data):
    return AES.new(KEY, AES.MODE_CBC, IV).encrypt(data)




def encrypt_ecb(data):
    return AES.new(b'0123456789abcdef', AES.MODE_ECB).encrypt(data)
