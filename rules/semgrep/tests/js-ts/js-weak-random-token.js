// Test cases for rules/semgrep/js-ts/js-weak-random-token.yml (own snippets).
const crypto = require("crypto");

function makeInvite() {
  // ruleid: js-weak-random-token
  const inviteCode = Math.random().toString(36).slice(2, 10);
  return inviteCode;
}

function buildLink(user) {
  // ruleid: js-weak-random-token
  const resetToken = "r" + Math.floor(Math.random() * 1e9);
  return `/reset/${user}/${resetToken}`;
}

function payload() {
  return {
    // ruleid: js-weak-random-token
    sessionId: String(Math.random()).slice(2),
    createdAt: Date.now(),
  };
}

const roll = Math.random;
function generateApiKey() {
  // ruleid: js-weak-random-token
  return "k_" + roll().toString(16).slice(2);
}

// ruleid: js-weak-random-token
const newOtp = () => Math.floor(100000 + Math.random() * 900000);

function okJitter() {
  // ok: js-weak-random-token
  const jitterMs = Math.floor(Math.random() * 300);
  return jitterMs;
}

function okPick(list) {
  // ok: js-weak-random-token
  const chosen = list[Math.floor(Math.random() * list.length)];
  return chosen;
}

function okSecure() {
  // ok: js-weak-random-token
  const token = crypto.randomBytes(24).toString("hex");
  return token;
}

function okUuid() {
  // ok: js-weak-random-token
  const requestId = crypto.randomUUID();
  return requestId;
}
