// @ts-nocheck
/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-ssrf-request-data.yml.
// Each annotation comment applies to the line directly below it.
import axios from "axios";
import http from "http";
import { NextResponse } from "next/server";

const ALLOWED_FEED_HOSTS = new Set(["feeds.example.com", "news.example.org"]);
const STATS_URL = "http://stats.internal.example:8080/health";

export async function importFeed(req: Request) {
  const { feedUrl } = await req.json();
  // ruleid: js-ssrf-request-data
  const res = await fetch(feedUrl);
  return NextResponse.json({ length: (await res.text()).length });
}

export async function proxyGet(req: any, res: any) {
  // ruleid: js-ssrf-request-data
  const r = await axios.get(req.query.url);
  res.json(r.data);
}

export function rawHttp(req: any, res: any) {
  // ruleid: js-ssrf-request-data
  http.get(req.body.target, (r) => r.pipe(res));
}

export async function safeFixedUrl() {
  // ok: js-ssrf-request-data
  const status = await fetch(STATS_URL).then((r) => r.status);
  return status;
}

export async function safeFixedHost(req: any) {
  // ok: js-ssrf-request-data
  const r = await fetch(`https://api.example.com/items/${req.params.id}`);
  return r.json();
}

export async function safeAllowListed(req: Request) {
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
  // ok: js-ssrf-request-data
  const res = await fetch(url, { redirect: "error" });
  return NextResponse.json({ length: (await res.text()).length });
}
