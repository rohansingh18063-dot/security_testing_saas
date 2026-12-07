import { NextResponse } from "next/server";
import { query } from "../../../lib/db";
import { signToken } from "../../../lib/auth";

const SLACK_TOKEN = process.env.SLACK_TOKEN ?? "";
const ALLOWED_NEXT_PATHS = new Set(["/", "/dashboard", "/posts"]);

async function notifyLogin(user: string) {
  if (!SLACK_TOKEN) return;
  await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${SLACK_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ channel: "#logins", text: `login: ${user}` }),
  });
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const next = searchParams.get("next") ?? "/";
  // Only same-site paths from the allow-list; anything else goes home.
  const target = ALLOWED_NEXT_PATHS.has(next) ? next : "/";
  return NextResponse.redirect(new URL(target, req.url));
}

export async function POST(req: Request) {
  const { email, password } = await req.json();
  const rows = await query(
    "SELECT id, role FROM users WHERE email = $1 AND password = crypt($2, password)",
    [email, password],
  );
  if (rows.length === 0) return NextResponse.json({ error: "invalid" }, { status: 401 });
  await notifyLogin(String(email));
  const res = NextResponse.json({ token: signToken(rows[0].id, rows[0].role) });
  // Constant path redirect hint for the client.
  res.headers.set("x-redirect", "/dashboard");
  return NextResponse.redirect(new URL("/dashboard", req.url), { headers: res.headers });
}
