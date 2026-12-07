// @ts-nocheck
/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-open-redirect.yml.
// Each annotation comment applies to the line directly below it.
import { NextResponse } from "next/server";

const ALLOWED_NEXT_PATHS = new Set(["/", "/dashboard", "/posts"]);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const next = searchParams.get("next") ?? "/";
  // ruleid: js-open-redirect
  return NextResponse.redirect(next);
}

export function expressLogin(req: any, res: any) {
  // ruleid: js-open-redirect
  res.redirect(req.query.next);
}

export function expressReturnTo(req: any, res: any) {
  // ruleid: js-open-redirect
  res.redirect(302, req.body.returnTo);
}

export async function safeTernary(req: Request) {
  const { searchParams } = new URL(req.url);
  const next = searchParams.get("next") ?? "/";
  const target = ALLOWED_NEXT_PATHS.has(next) ? next : "/";
  // ok: js-open-redirect
  return NextResponse.redirect(new URL(target, req.url));
}

export async function safeGuard(req: Request) {
  const { searchParams } = new URL(req.url);
  const next = searchParams.get("next") ?? "/";
  if (!ALLOWED_NEXT_PATHS.has(next)) {
    return NextResponse.redirect(new URL("/", req.url));
  }
  // ok: js-open-redirect
  return NextResponse.redirect(new URL(next, req.url));
}

export async function safeConstant(req: Request) {
  // ok: js-open-redirect
  return NextResponse.redirect(new URL("/dashboard", req.url));
}

export function safeLocalPath(req: any, res: any) {
  // ok: js-open-redirect
  res.redirect("/items/" + req.params.id);
}
