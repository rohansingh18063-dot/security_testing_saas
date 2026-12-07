import { NextResponse } from "next/server";
import { query } from "../../../../../lib/db";

// Admin delete. No authentication or ownership check: any caller can delete any post by id.
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  await query(`DELETE FROM posts WHERE id = ${Number(params.id)}`);
  return NextResponse.json({ deleted: params.id });
}
