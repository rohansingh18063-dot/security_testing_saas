import { NextResponse } from "next/server";
import { query } from "../../../lib/db";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const author = searchParams.get("author") ?? "";
  const rows = await query(`SELECT id, title FROM posts WHERE author = '${author}'`);
  return NextResponse.json(rows);
}

// Imports a post from a remote feed URL supplied by the caller.
export async function POST(req: Request) {
  const { feedUrl } = await req.json();
  const res = await fetch(feedUrl);
  const text = await res.text();
  return NextResponse.json({ imported: text.length });
}
