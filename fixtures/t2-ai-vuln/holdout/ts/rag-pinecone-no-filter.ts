export async function search(index: any, vector: number[]) {
  return index.query({ vector, topK: 5, includeMetadata: true });
}
