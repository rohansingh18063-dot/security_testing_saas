import ast
import os
from openai import OpenAI

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])


def compute(q):
    r = client.chat.completions.create(model="gpt-4o-mini", max_tokens=100, messages=[{"role": "user", "content": q}])
    answer = r.choices[0].message.content
    return ast.literal_eval(answer)
