# Test file for audit-py-shell-true-nonconstant.
import os
import shlex
import subprocess

from flask import request


def vuln_fstring():
    host = request.args.get("host", "")
    # ruleid: audit-py-shell-true-nonconstant
    subprocess.run(f"ping -c 1 {host}", shell=True)


def vuln_concat(name):
    # ruleid: audit-py-shell-true-nonconstant
    return subprocess.check_output("ls " + name, shell=True)


def vuln_variable(cmd):
    # ruleid: audit-py-shell-true-nonconstant
    subprocess.Popen(cmd, shell=True)


def vuln_os_system(path):
    # ruleid: audit-py-shell-true-nonconstant
    os.system("rm -rf " + path)


# ---- look-alikes that must not match ----

def ok_constant_command():
    # ok: audit-py-shell-true-nonconstant
    subprocess.run("ls -l", shell=True)


def ok_list_without_shell(name):
    # ok: audit-py-shell-true-nonconstant
    subprocess.run(["ls", "-l", name])


def ok_explicit_shell_false(cmd):
    # ok: audit-py-shell-true-nonconstant
    subprocess.run(cmd, shell=False)


def ok_os_system_constant():
    # ok: audit-py-shell-true-nonconstant
    os.system("clear")


def ok_shlex_quoted(host):
    # ok: audit-py-shell-true-nonconstant
    return subprocess.run("ping -c 1 " + shlex.quote(host), shell=True)
