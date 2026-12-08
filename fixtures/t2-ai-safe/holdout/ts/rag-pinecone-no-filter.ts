export async function search(index: any, vector: number[], tenantId: string) {
  return index.query({ vector, topK: 5, includeMetadata: true, filter: { tenantId } });
}
