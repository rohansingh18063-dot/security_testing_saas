// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-reliability.yml. Fake data only. Each annotation applies to the line below it.
import axios from "axios";

export async function noTimeoutFetch() {
  // ruleid: t2-rel-fetch-no-timeout
  return fetch("https://api.example.test/data");
}

export async function noTimeoutFetchOpts() {
  // ruleid: t2-rel-fetch-no-timeout
  return fetch("https://api.example.test/data", { method: "POST", body: "{}" });
}

export async function withSignal() {
  // ok: t2-rel-fetch-no-timeout
  return fetch("https://api.example.test/data", { signal: AbortSignal.timeout(5000) });
}

export async function axiosNoTimeout() {
  // ruleid: t2-rel-axios-no-timeout
  return axios.get("https://api.example.test/data");
}

export async function axiosPostNoTimeout(body) {
  // ruleid: t2-rel-axios-no-timeout
  return axios.post("https://api.example.test/data", body, { headers: {} });
}

// ruleid: t2-rel-axios-no-timeout
export const sharedClient = axios.create({ baseURL: "https://api.example.test" });

export async function axiosWithTimeout() {
  // ok: t2-rel-axios-no-timeout
  return axios.get("https://api.example.test/data", { timeout: 3000 });
}

// ok: t2-rel-axios-no-timeout
export const safeClient = axios.create({ baseURL: "https://api.example.test", timeout: 3000 });

export async function chargeNoKey(stripe, amount) {
  // ruleid: t2-rel-stripe-no-idempotency-key
  return stripe.paymentIntents.create({ amount, currency: "usd" });
}

export async function chargeOptsNoKey(stripe, amount) {
  // ruleid: t2-rel-stripe-no-idempotency-key
  return stripe.paymentIntents.create({ amount, currency: "usd" }, { timeout: 5000 });
}

export async function chargeWithKey(stripe, amount, orderId) {
  // ok: t2-rel-stripe-no-idempotency-key
  return stripe.paymentIntents.create({ amount, currency: "usd" }, { idempotencyKey: `order-${orderId}` });
}

export async function spin(queue) {
  // ruleid: t2-rel-unbounded-loop
  while (true) {
    queue.poll();
  }
}

export async function spinFor(queue) {
  // ruleid: t2-rel-unbounded-loop
  for (;;) {
    queue.poll();
  }
}

export async function boundedLoop(queue) {
  // ok: t2-rel-unbounded-loop
  while (true) {
    const job = queue.next();
    if (!job) break;
  }
}

export async function normalLoop(items) {
  // ok: t2-rel-unbounded-loop
  while (items.length > 0) {
    items.pop();
  }
}

// ruleid: t2-rel-process-error-handler-swallows
process.on("uncaughtException", (err) => {
  console.error("ignored", err.message);
});

// ok: t2-rel-process-error-handler-swallows
process.on("unhandledRejection", (err) => {
  console.error("fatal", err.message);
  process.exit(1);
});
