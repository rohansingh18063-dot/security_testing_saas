import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set");

export const pool = new Pool({ connectionString });

// Always parameterized: callers pass values separately from the SQL text.
export async function query(text: string, params: unknown[] = []) {
  const result = await pool.query(text, params);
  return result.rows;
}
