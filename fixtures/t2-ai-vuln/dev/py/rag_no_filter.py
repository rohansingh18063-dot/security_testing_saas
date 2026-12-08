def retrieve(collection, question):
    return collection.query(query_texts=[question], n_results=5)
