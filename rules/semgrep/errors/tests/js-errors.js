// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-errors.yml. Fake data only. Each annotation applies to the line below it.
const app = {};
const logger = { info() {}, error() {} };

export function emptyCatch() {
  // ruleid: t2-errors-empty-catch
  try {
    JSON.parse("{");
  } catch (e) {}
}

export function emptyCatchNoBinding() {
  // ruleid: t2-errors-empty-catch
  try {
    JSON.parse("{");
  } catch {}
}

export function loggedCatch() {
  // ok: t2-errors-empty-catch
  try {
    JSON.parse("{");
  } catch (e) {
    logger.error("parse failed", e.message);
  }
}

export function swallowedPromise(p) {
  // ruleid: t2-errors-promise-catch-swallow
  return p.catch(() => {});
}

export function swallowedPromiseNull(p) {
  // ruleid: t2-errors-promise-catch-swallow
  return p.catch(() => null);
}

export function handledPromise(p) {
  // ok: t2-errors-promise-catch-swallow
  return p.catch((e) => logger.error("failed", e.message));
}

app.get("/boom", (req, res) => {
  try {
    throw new Error("x");
  } catch (err) {
    // ruleid: t2-errors-stack-to-client
    res.status(500).send(err.stack);
  }
});

app.get("/boom2", (req, res) => {
  try {
    throw new Error("x");
  } catch (error) {
    // ruleid: t2-errors-stack-to-client
    res.json({ message: "failed", stack: error.stack });
  }
});

app.get("/boom3", (req, res) => {
  try {
    throw new Error("x");
  } catch (err) {
    logger.error(err.stack);
    // ok: t2-errors-stack-to-client
    res.status(500).send("Something went wrong");
  }
});

app.get("/raw", (req, res) => {
  try {
    throw new Error("x");
  } catch (err) {
    // ruleid: t2-errors-raw-error-to-client
    res.status(500).json(err);
  }
});

app.get("/raw2", (req, res) => {
  try {
    throw new Error("x");
  } catch (err) {
    // ok: t2-errors-raw-error-to-client
    res.status(500).json({ error: "failed" });
  }
});

export function logSecrets(user, password, apiKey) {
  // ruleid: t2-errors-secret-in-log
  console.log("login attempt", password);
  // ruleid: t2-errors-secret-in-log
  logger.info("calling vendor", apiKey);
  // ruleid: t2-errors-secret-in-log
  console.log(user.accessToken);
  // ruleid: t2-errors-secret-in-log
  logger.info(`token is ${password}`);
}

export function logSafe(user) {
  // ok: t2-errors-secret-in-log
  console.log("password reset email sent");
  // ok: t2-errors-secret-in-log
  logger.info("user logged in", user.id);
}

app.post("/log", (req, res) => {
  // ruleid: t2-errors-log-request-payload
  console.log(req.body);
  // ruleid: t2-errors-log-request-payload
  logger.info("incoming", req.headers);
  // ok: t2-errors-log-request-payload
  logger.info("incoming", req.method, req.path);
  res.sendStatus(204);
});

function devOnlyStack(err, req, res) {
  // ok: t2-errors-stack-to-client
  res.status(500).json({ error: "failed", stack: process.env.NODE_ENV === "production" ? undefined : err.stack });
}

function leakStack(err, req, res) {
  // ruleid: t2-errors-stack-to-client
  res.status(500).json({ error: "failed", stack: err.stack });
}
