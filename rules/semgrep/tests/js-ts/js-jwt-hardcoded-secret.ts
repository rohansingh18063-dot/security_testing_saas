// @ts-nocheck
/* eslint-disable */
// Test cases for rules/semgrep/js-ts/js-jwt-hardcoded-secret.yml. All secret values here are obviously fake.
// Each annotation comment applies to the line directly below it.
import jwt from "jsonwebtoken";

const FAKE_LITERAL_SECRET = "fake-secret-for-rule-test-only";
const ENV_SECRET = process.env.JWT_SECRET;
const config = { jwtSecret: process.env.JWT_SECRET };

export function signLiteral(userId: number) {
  // ruleid: js-jwt-hardcoded-secret
  return jwt.sign({ sub: userId }, "fake-inline-secret", { expiresIn: "1h" });
}

export function verifyLiteral(token: string) {
  // ruleid: js-jwt-hardcoded-secret
  return jwt.verify(token, "fake-inline-secret");
}

export function signFallback(userId: number) {
  // ruleid: js-jwt-hardcoded-secret
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET || "fake-dev-secret");
}

export function signViaConstant(userId: number) {
  // ok: js-jwt-hardcoded-secret
  return jwt.sign({ sub: userId }, FAKE_LITERAL_SECRET, { expiresIn: "7d" });
}

export function verifyViaConstant(token: string) {
  // ok: js-jwt-hardcoded-secret
  return jwt.verify(token, FAKE_LITERAL_SECRET);
}

export function signFromEnv(userId: number) {
  // ok: js-jwt-hardcoded-secret
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET);
}

export function signFromEnvConst(userId: number) {
  // ok: js-jwt-hardcoded-secret
  return jwt.sign({ sub: userId }, ENV_SECRET as string, { algorithm: "HS256" });
}

export function verifyFromConfig(token: string) {
  // ok: js-jwt-hardcoded-secret
  return jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
}

export function decodeOnly(token: string) {
  // ok: js-jwt-hardcoded-secret
  return jwt.decode(token);
}
