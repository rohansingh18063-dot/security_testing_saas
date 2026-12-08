from flask import request
from langchain_core.prompts import ChatPromptTemplate


def build():
    topic = request.args.get("topic")
    return ChatPromptTemplate.from_messages([("system", "You discuss the catalogue"), ("human", f"{topic}: {{q}}")])
