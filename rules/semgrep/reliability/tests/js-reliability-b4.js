// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-reliability-b4.yml. Fake data only. Each annotation applies to the line below it.
const http = require('http');
const express = require('express');

function probe(url, cb) {
  // ruleid: t2-rel-node-http-no-timeout
  http.get(url, (res) => cb(res.statusCode));
  // ok: t2-rel-node-http-no-timeout
  http.get(url, { timeout: 3000 }, (res) => cb(res.statusCode));
}

async function retryForever(fn) {
  // ruleid: t2-rel-unbounded-retry
  while (true) {
    try {
      return await fn();
    } catch (e) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

async function retryBounded(fn) {
  let tries = 0;
  // ok: t2-rel-unbounded-retry
  while (true) {
    try {
      return await fn();
    } catch (e) {
      if (++tries >= 5) throw e;
    }
  }
}

function fireAndForget(task) {
  // ruleid: t2-rel-then-no-catch
  task.start().then((r) => console.log(r));
  // ok: t2-rel-then-no-catch
  task.start().then((r) => console.log(r)).catch((e) => console.error(e));
  // ok: t2-rel-then-no-catch
  return task.start().then((r) => r);
}

const bare = express();
// ruleid: t2-rel-no-graceful-shutdown
bare.listen(4000);
// The ok case (a SIGTERM/SIGINT handler anywhere in the file) cannot share a file with the ruleid case, because the
// handler suppresses the finding for the whole file; it is covered by the safe twins in fixtures/t2-reliability-safe.

async function keepsPromise(task) {
  // ok: t2-rel-then-no-catch
  const p = task.start().then((r) => r);
  // ok: t2-rel-then-no-catch
  await task.start().then((r) => r);
  return p;
}
