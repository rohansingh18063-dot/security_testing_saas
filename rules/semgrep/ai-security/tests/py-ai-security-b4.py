# Test cases for ../py-ai-security-b4.yml. Fake data only. Each annotation applies to the line below it.
import json
from pydantic import BaseModel


class Shape(BaseModel):
    id: str


def unchecked(client, q):
    r = client.chat.completions.create(model="m", max_tokens=50, messages=[{"role": "user", "content": q}])
    # ruleid: t2-py-ai-output-no-validation
    return json.loads(r.choices[0].message.content)


def checked(client, q):
    r = client.chat.completions.create(model="m", max_tokens=50, messages=[{"role": "user", "content": q}])
    # ok: t2-py-ai-output-no-validation
    return Shape.model_validate(json.loads(r.choices[0].message.content))


def not_llm(text):
    # ok: t2-py-ai-output-no-validation
    return json.loads(text)


# ruleid: t2-py-ai-hardcoded-llm-key
c1 = OpenAI(api_key="placeholder-llm-key-for-test")
# ruleid: t2-py-ai-hardcoded-llm-key
c2 = anthropic.Anthropic(api_key="placeholder-llm-key-for-test")
# ok: t2-py-ai-hardcoded-llm-key
c3 = OpenAI(api_key=os.environ["OPENAI_API_KEY"])
# ok: t2-py-ai-hardcoded-llm-key
c4 = Widget(api_key="not-an-llm-sdk")

# ruleid: t2-py-ai-agent-dangerous-tool
a1 = create_csv_agent(llm, "data.csv", allow_dangerous_code=True)
# ok: t2-py-ai-agent-dangerous-tool
a2 = create_csv_agent(llm, "data.csv", allow_dangerous_code=False)
# ok: t2-py-ai-agent-dangerous-tool
a3 = create_csv_agent(llm, "data.csv")


def search(collection, q, owner):
    # ruleid: t2-py-ai-rag-no-access-filter
    open_hits = collection.query(query_texts=[q], n_results=3)
    # ok: t2-py-ai-rag-no-access-filter
    scoped = collection.query(query_texts=[q], n_results=3, where={"owner": owner})
    return open_hits, scoped
