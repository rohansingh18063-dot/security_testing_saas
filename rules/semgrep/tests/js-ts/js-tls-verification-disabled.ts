// @ts-nocheck
// Test cases for rules/semgrep/js-ts/js-tls-verification-disabled.yml (own snippets).
import https from "https";
import tls from "tls";
import axios from "axios";

// ruleid: js-tls-verification-disabled
const lax = new https.Agent({ rejectUnauthorized: false });

export function a() {
  // ruleid: js-tls-verification-disabled
  return axios.get("https://x.example/y", { httpsAgent: new https.Agent({ rejectUnauthorized: false, keepAlive: true }) });
}

export function b() {
  // ruleid: js-tls-verification-disabled
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
}

export function c() {
  // ruleid: js-tls-verification-disabled
  return tls.connect({ host: "h", port: 443, rejectUnauthorized: false });
}

export function d() {
  // ruleid: js-tls-verification-disabled
  return tls.connect({ host: "h", checkServerIdentity: () => undefined });
}

// ok: js-tls-verification-disabled
const strict = new https.Agent({ rejectUnauthorized: true });
// ok: js-tls-verification-disabled
const dflt = new https.Agent({ keepAlive: true });
export function e(opts: { verify: boolean }) {
  // ok: js-tls-verification-disabled
  return tls.connect({ host: "h", rejectUnauthorized: opts.verify });
}
export function f() {
  // ok: js-tls-verification-disabled
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
}
