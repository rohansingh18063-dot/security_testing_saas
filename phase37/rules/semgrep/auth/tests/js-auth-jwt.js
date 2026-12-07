// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-auth-jwt.yml. All values are obviously fake. Each annotation applies to the line below it.
import jwt from "jsonwebtoken";

const FAKE_KEY = process.env.JWT_SECRET;

export function verifyNone(token) {
  // ruleid: t2-auth-jwt-alg-none
  return jwt.verify(token, FAKE_KEY, { algorithms: ["HS256", "none"] });
}

export function verifyNoneUpper(token) {
  // ruleid: t2-auth-jwt-alg-none
  return jwt.verify(token, FAKE_KEY, { algorithms: ["None"] });
}

export function verifyPinned(token) {
  // ok: t2-auth-jwt-alg-none
  return jwt.verify(token, FAKE_KEY, { algorithms: ["HS256"] });
}

export function verifyDefault(token) {
  // ok: t2-auth-jwt-alg-none
  return jwt.verify(token, FAKE_KEY);
}

export function verifyIgnoreExp(token) {
  // ruleid: t2-auth-jwt-ignore-expiration
  return jwt.verify(token, FAKE_KEY, { ignoreExpiration: true });
}

export function verifyIgnoreExpWithAlg(token) {
  // ruleid: t2-auth-jwt-ignore-expiration
  return jwt.verify(token, FAKE_KEY, { algorithms: ["HS256"], ignoreExpiration: true });
}

export function verifyKeepsExp(token) {
  // ok: t2-auth-jwt-ignore-expiration
  return jwt.verify(token, FAKE_KEY, { ignoreExpiration: false });
}

export function signNoExpiry(user) {
  // ruleid: t2-auth-jwt-no-expiry
  return jwt.sign({ sub: user.id }, FAKE_KEY);
}

export function signExpiresIn(user) {
  // ok: t2-auth-jwt-no-expiry
  return jwt.sign({ sub: user.id }, FAKE_KEY, { expiresIn: "15m" });
}

export function signPayloadExp(user) {
  // ok: t2-auth-jwt-no-expiry
  return jwt.sign({ sub: user.id, exp: 1999999999 }, FAKE_KEY);
}

export function decodeOnly(token) {
  // ruleid: t2-auth-jwt-decode-only
  return jwt.decode(token);
}

export function decodeComplete(token) {
  // ruleid: t2-auth-jwt-decode-only
  return jwt.decode(token, { complete: true });
}

export function notAJwtLibrary(codec, token) {
  // ok: t2-auth-jwt-decode-only
  return codec.decode(token);
}
