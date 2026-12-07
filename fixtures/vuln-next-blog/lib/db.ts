import { Pool } from "pg";

// FAKE credentials for a fixture; grants access to nothing.
const connectionString = "postgres://blog_admin:Sup3rS3cretPassw0rd@db.internal.example:5432/blog";

export const pool = new Pool({ connectionString });

export async function query(text: string) {
  const result = await pool.query(text);
  return result.rows;
}
