import { NextResponse } from "next/server";
import { query } from "../../../lib/db";

const ALLOWED_FEED_HOSTS = new Set(["feeds.example.com", "news.example.org"]);
// Fixed internal constant URL; no user input reaches it.
const STATS_URL = "http://stats.internal.example:8080/health";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const author = searchParams.get("author") ?? "";
  const rows = await query("SELECT id, title FROM posts WHERE author = $1", [author]);
  const stats = await fetch(STATS_URL).then((r) => r.status);
  return NextResponse.json({ rows, statsStatus: stats });
}

// Imports a post from a remote feed, only from allow-listed https hosts.
export async function POST(req: Request) {
  const { feedUrl } = await req.json();
  let url: URL;
  try {
    url = new URL(String(feedUrl));
  } catch {
    return NextResponse.json({ error: "bad url" }, { status: 400 });
  }
  if (url.protocol !== "https:" || !ALLOWED_FEED_HOSTS.has(url.hostname)) {
    return NextResponse.json({ error: "host not allowed" }, { status: 400 });
  }
  const res = await fetch(url, { redirect: "error" });
  const text = await res.text();
  return NextResponse.json({ imported: text.length });
}
