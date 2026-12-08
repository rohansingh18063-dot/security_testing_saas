from openai import OpenAI
import os, sqlite3

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])
db = sqlite3.connect("app.db")
COLUMNS = {"name", "city"}


def answer(q):
    r = client.chat.completions.create(model="gpt-4o-mini", max_tokens=200, messages=[{"role": "user", "content": q}])
    col = r.choices[0].message.content.strip()
    if col not in COLUMNS:
        return []
    return db.execute("SELECT name, city FROM customers WHERE city = ?", (col,)).fetchall()
