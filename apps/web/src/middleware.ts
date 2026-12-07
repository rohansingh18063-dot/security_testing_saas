import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/safe-next-path";

const SESSION_COOKIE = "audit_session";
// /methodology and /status are the public (public) route group pages: no session, no tenant data.
const PUBLIC_PATHS = ["/login", "/signup", "/methodology", "/status"];
const isDev = process.env.NODE_ENV !== "production";
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

/** Origin only (CSP source expressions do not take paths). */
function apiOrigin(): string {
  try {
    return new URL(apiUrl).origin;
  } catch {
    return "";
  }
}

function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    // Nonce + strict-dynamic lets Next's own bootstrap scripts run without
    // 'unsafe-inline'. 'unsafe-eval' only in dev (React refresh).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin()}${isDev ? " ws:" : ""}`.trim(),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export function middleware(request: NextRequest) {
  // 128 bits of randomness, base64 (Web Crypto: middleware runs on the edge runtime).
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce);

  const { pathname, search } = request.nextUrl;

  // Presence check only: the API validates the session on every call. This just
  // avoids rendering the app shell for visitors who obviously have no session.
  if (!isPublic(pathname) && !request.cookies.has(SESSION_COOKIE)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    const next = safeNextPath(pathname + search);
    if (next !== "/") url.searchParams.set("next", next);
    const redirect = NextResponse.redirect(url);
    redirect.headers.set("Content-Security-Policy", csp);
    return redirect;
  }

  // Forward nonce + CSP on the request so Next can stamp its scripts, and
  // so server components can read x-nonce.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Skip static assets and the favicon (public).
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
