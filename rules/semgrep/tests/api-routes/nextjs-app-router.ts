// @ts-nocheck
/* eslint-disable */
// Test cases for phase2/rules/semgrep/api-routes/nextjs-app-router.yml (NOT RUN YET).
// The rule matches in any file; the adapter keeps only app/**/route.* files (tested in the adapter test).
import { NextResponse } from "next/server";

// ruleid: api-route-next-handler
export async function GET(req: Request) {
  return NextResponse.json({ ok: true });
}

// ruleid: api-route-next-handler
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  // ruleid: api-route-next-auth-hint
  const session = getSession(req);
  if (!session) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  return NextResponse.json({ deleted: params.id });
}

// ruleid: api-route-next-handler
export function POST(req: Request) {
  return NextResponse.json({});
}

// ruleid: api-route-next-handler
export const PUT = async (req: Request) => NextResponse.json({});

// ok: api-route-next-handler
export async function helper(req: Request) {
  return 1;
}

// ok: api-route-next-handler
export async function get(req: Request) {
  return 1;
}

// ok: api-route-next-handler
async function GET_INTERNAL() {}

// ok: api-route-next-auth-hint
const x = formatSession(req);
