import os
from flask import render_template_string
from openai import OpenAI

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])


def page(q):
    r = client.chat.completions.create(model="gpt-4o-mini", max_tokens=200, messages=[{"role": "user", "content": q}])
    return render_template_string("<p>{{ text }}</p>", text=r.choices[0].message.content)
