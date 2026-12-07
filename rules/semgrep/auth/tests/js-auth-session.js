// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-auth-session.yml. All values are obviously fake. Each annotation applies to the line below it.
import session from "express-session";
import cookieSession from "cookie-session";
import bcrypt from "bcrypt";
import cors from "cors";

const app = {};

// ruleid: t2-auth-session-secret-literal
app.use(session({ secret: "fake-session-secret", resave: false }));

// ruleid: t2-auth-session-secret-literal
app.use(cookieSession({ keys: ["fake-key-one", "fake-key-two"] }));

// ok: t2-auth-session-secret-literal
app.use(session({ secret: process.env.SESSION_SECRET, resave: false }));

// ok: t2-auth-session-secret-literal
app.use(cookieSession({ keys: [process.env.KEY_A] }));

// ruleid: t2-auth-session-samesite-none
app.use(session({ secret: process.env.S, cookie: { sameSite: "none", secure: true } }));

// ruleid: t2-auth-session-samesite-none
app.use(cookieSession({ keys: [process.env.K], sameSite: "none" }));

// ok: t2-auth-session-samesite-none
app.use(session({ secret: process.env.S, cookie: { sameSite: "lax", secure: true } }));

export async function lowCost(pw) {
  // ruleid: t2-auth-bcrypt-low-cost
  return bcrypt.hash(pw, 4);
}

export function lowCostSync(pw) {
  // ruleid: t2-auth-bcrypt-low-cost
  return bcrypt.hashSync(pw, 8);
}

export async function goodCost(pw) {
  // ok: t2-auth-bcrypt-low-cost
  return bcrypt.hash(pw, 12);
}

export async function variableCost(pw, rounds) {
  // ok: t2-auth-bcrypt-low-cost
  return bcrypt.hash(pw, rounds);
}

// ruleid: t2-auth-cors-credentials-any-origin
app.use(cors({ origin: true, credentials: true }));

// ruleid: t2-auth-cors-credentials-any-origin
app.use(cors({ origin: "*", credentials: true }));

// ok: t2-auth-cors-credentials-any-origin
app.use(cors({ origin: ["https://app.example.test"], credentials: true }));

// ok: t2-auth-cors-credentials-any-origin
app.use(cors({ origin: "*" }));
