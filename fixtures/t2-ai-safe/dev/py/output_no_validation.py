import json
import os
from openai import OpenAI
from pydantic import BaseModel

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])


class Order(BaseModel):
    sku: str
    qty: int


def extract(text):
    r = client.chat.completions.create(model="gpt-4o-mini", max_tokens=300, messages=[{"role": "user", "content": text}])
    return Order.model_validate(json.loads(r.choices[0].message.content))
