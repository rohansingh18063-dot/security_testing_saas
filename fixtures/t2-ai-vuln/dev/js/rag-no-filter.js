async function retrieve(store, query) {
  return store.similaritySearch(query, 4);
}

module.exports = { retrieve };
