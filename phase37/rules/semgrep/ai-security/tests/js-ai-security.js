// @ts-nocheck
/* eslint-disable */
// Test cases for ../js-ai-security.yml. Fake data only. Each annotation applies to the line below it.
import { exec } from "node:child_process";
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import DOMPurify from "dompurify";
import vm from "node:vm";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const db = { query() {} };
const app = {};

export async function evalIt(prompt) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [{ role: "user", content: prompt }] });
  const code = resp.choices[0].message.content;
  // ruleid: t2-ai-llm-output-to-code-exec
  eval(code);
}

export async function newFunctionIt(prompt) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  // ruleid: t2-ai-llm-output-to-code-exec
  return new Function(resp.choices[0].message.content)();
}

export async function showOnly(prompt) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  // ok: t2-ai-llm-output-to-code-exec
  console.log(resp.choices[0].message.content);
  // ok: t2-ai-llm-output-to-code-exec
  eval("1 + 1");
}

export async function shellIt(prompt) {
  const msg = await anthropic.messages.create({ model: "m", max_tokens: 100, messages: [] });
  const cmd = msg.content[0].text;
  // ruleid: t2-ai-llm-output-to-shell
  exec(cmd);
}

export async function shellFixed(prompt) {
  const msg = await anthropic.messages.create({ model: "m", max_tokens: 100, messages: [] });
  const choice = msg.content[0].text === "status" ? "git status" : "true";
  // ok: t2-ai-llm-output-to-shell
  exec("git status");
}

export async function sqlIt(question) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  const sql = resp.choices[0].message.content;
  // ruleid: t2-ai-llm-output-to-sql
  await db.query(sql);
}

export async function sqlParameterised(question) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  const id = Number(resp.choices[0].message.content);
  // ok: t2-ai-llm-output-to-sql
  await db.query("SELECT * FROM items WHERE id = $1", [id]);
}

app.post("/summarise", async (req, res) => {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  // ruleid: t2-ai-llm-output-to-html
  res.send(resp.choices[0].message.content);
});

export async function innerHtmlIt(el) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  // ruleid: t2-ai-llm-output-to-html
  el.innerHTML = resp.choices[0].message.content;
}

export async function sanitisedHtml(el) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  // ok: t2-ai-llm-output-to-html
  el.innerHTML = DOMPurify.sanitize(resp.choices[0].message.content);
}

export async function textContent(el) {
  const resp = await client.chat.completions.create({ model: "m", max_tokens: 100, messages: [] });
  // ok: t2-ai-llm-output-to-html
  el.textContent = resp.choices[0].message.content;
}

app.post("/ask", async (req, res) => {
  const persona = req.body.persona;
  const resp = await client.chat.completions.create({
    model: "m",
    max_tokens: 100,
    messages: [
      // ruleid: t2-ai-user-input-in-system-prompt
      { role: "system", content: `You are ${persona}` },
      { role: "user", content: "hello" },
    ],
  });
  res.json({ text: resp.choices[0].message.content });
});

app.post("/ask-safe", async (req, res) => {
  const question = req.body.question;
  const resp = await client.chat.completions.create({
    model: "m",
    max_tokens: 100,
    messages: [
      // ok: t2-ai-user-input-in-system-prompt
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: question },
    ],
  });
  res.json({ text: resp.choices[0].message.content });
});

// ruleid: t2-ai-api-key-in-browser-env
export const leaked = process.env.NEXT_PUBLIC_OPENAI_API_KEY;

// ruleid: t2-ai-api-key-in-browser-env
export const leakedVite = import.meta.env.VITE_ANTHROPIC_API_KEY;

// ok: t2-ai-api-key-in-browser-env
export const serverOnly = process.env.OPENAI_API_KEY;

// ok: t2-ai-api-key-in-browser-env
export const publicSite = process.env.NEXT_PUBLIC_SITE_URL;

// ruleid: t2-ai-sdk-allow-browser
export const browserClient = new OpenAI({ apiKey: "fake-key-for-test-only", dangerouslyAllowBrowser: true });

// ok: t2-ai-sdk-allow-browser
export const serverClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function unbounded(prompt) {
  // ruleid: t2-ai-no-max-tokens
  return client.chat.completions.create({ model: "m", messages: [{ role: "user", content: prompt }] });
}

export async function bounded(prompt) {
  // ok: t2-ai-no-max-tokens
  return client.chat.completions.create({ model: "m", max_tokens: 256, messages: [{ role: "user", content: prompt }] });
}
