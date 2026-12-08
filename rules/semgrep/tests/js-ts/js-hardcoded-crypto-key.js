// Test cases for rules/semgrep/js-ts/js-hardcoded-crypto-key.yml (own snippets; the key bytes are obviously fake).
const crypto = require("crypto");
const { createCipheriv, createDecipheriv, randomBytes } = require("crypto");

const FILE_KEY = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
const FIXED_IV = Buffer.alloc(16, 0);

function a(data) {
  // ruleid: js-hardcoded-crypto-key
  const c = crypto.createCipheriv("aes-256-cbc", FILE_KEY, randomBytes(16));
  return Buffer.concat([c.update(data), c.final()]);
}

function b(data) {
  // ruleid: js-hardcoded-crypto-key
  const c = createCipheriv("aes-256-cbc", process.env.APP_KEY ? Buffer.from(process.env.APP_KEY, "hex") : randomBytes(32), FIXED_IV);
  return Buffer.concat([c.update(data), c.final()]);
}

function c(data) {
  // ruleid: js-hardcoded-crypto-key
  const d = createDecipheriv("aes-128-cbc", "sixteen-byte-key", "sixteen-byte-iv!");
  return d.update(data);
}

function d(data) {
  const key = crypto.createHash("sha256").update("a-built-in-passphrase").digest();
  // ruleid: js-hardcoded-crypto-key
  const c = crypto.createCipheriv("aes-256-cbc", key, randomBytes(16));
  return c.update(data);
}

function okEnv(data) {
  const iv = crypto.randomBytes(16);
  // ok: js-hardcoded-crypto-key
  const c = crypto.createCipheriv("aes-256-gcm", Buffer.from(process.env.DATA_KEY, "base64"), iv);
  return Buffer.concat([iv, c.update(data), c.final()]);
}

async function okKms(data, kms) {
  const key = await kms.getDataKey();
  // ok: js-hardcoded-crypto-key
  const c = createCipheriv("aes-256-gcm", key, randomBytes(12));
  return c.update(data);
}
