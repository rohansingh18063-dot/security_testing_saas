# Test cases for ../py-ai-security.yml. Fake data only. Each annotation applies to the line below it.
import os
import subprocess

from flask import request, render_template_string
from markupsafe import Markup, escape
from openai import OpenAI

client = OpenAI(api_key=os.environ.get("OPENAI_API_KEY"))


def run_code(prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[{"role": "user", "content": prompt}])
    code = resp.choices[0].message.content
    # ruleid: t2-py-ai-llm-output-to-code-exec
    exec(code)


def eval_it(prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    # ruleid: t2-py-ai-llm-output-to-code-exec
    return eval(resp.choices[0].message.content)


def eval_literal(prompt):
    client.chat.completions.create(model="m", max_tokens=100, messages=[])
    # ok: t2-py-ai-llm-output-to-code-exec
    return eval("1 + 1")


def shell_it(prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    cmd = resp.choices[0].message.content
    # ruleid: t2-py-ai-llm-output-to-shell
    subprocess.run(cmd, shell=True)


def shell_fixed(prompt):
    client.chat.completions.create(model="m", max_tokens=100, messages=[])
    # ok: t2-py-ai-llm-output-to-shell
    subprocess.run(["git", "status"])


def sql_it(cur, prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    sql = resp.choices[0].message.content
    # ruleid: t2-py-ai-llm-output-to-sql
    cur.execute(sql)


def sql_param(cur, prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    item_id = int(resp.choices[0].message.content)
    # ok: t2-py-ai-llm-output-to-sql
    cur.execute("SELECT * FROM items WHERE id = %s", (item_id,))


def html_it(prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    # ruleid: t2-py-ai-llm-output-to-html
    return Markup(resp.choices[0].message.content)


def template_it(prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    # ruleid: t2-py-ai-llm-output-to-html
    return render_template_string(resp.choices[0].message.content)


def html_escaped(prompt):
    resp = client.chat.completions.create(model="m", max_tokens=100, messages=[])
    # ok: t2-py-ai-llm-output-to-html
    return Markup(escape(resp.choices[0].message.content))


def system_prompt_injection():
    persona = request.json["persona"]
    # ruleid: t2-py-ai-user-input-in-system-prompt
    return [{"role": "system", "content": f"You are {persona}"}, {"role": "user", "content": "hi"}]


def system_prompt_safe():
    question = request.json["question"]
    # ok: t2-py-ai-user-input-in-system-prompt
    return [{"role": "system", "content": "You are a helpful assistant."}, {"role": "user", "content": question}]


def unbounded(prompt):
    # ruleid: t2-py-ai-no-max-tokens
    return client.chat.completions.create(model="m", messages=[{"role": "user", "content": prompt}])


def bounded(prompt):
    # ok: t2-py-ai-no-max-tokens
    return client.chat.completions.create(model="m", max_tokens=256, messages=[{"role": "user", "content": prompt}])
