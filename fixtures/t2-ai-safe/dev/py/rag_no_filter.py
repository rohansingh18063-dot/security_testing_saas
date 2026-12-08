def retrieve(collection, question, user):
    return collection.query(query_texts=[question], n_results=5, where={"owner": user.id})
