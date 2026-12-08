async function retrieve(store, query, user) {
  return store.similaritySearch(query, 4, { tenantId: user.tenantId });
}

module.exports = { retrieve };
