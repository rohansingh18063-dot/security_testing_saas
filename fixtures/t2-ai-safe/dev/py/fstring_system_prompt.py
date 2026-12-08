from flask import request
from openai import OpenAI
import os

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])


def ask():
    return client.chat.completions.create(
        model="gpt-4o-mini",
        max_tokens=300,
        messages=[
            {"role": "system", "content": "Answer as a helpful assistant."},
            {"role": "user", "content": request.json["question"]},
        ],
    )
