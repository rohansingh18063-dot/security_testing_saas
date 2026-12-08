// @ts-nocheck
// Test cases for rules/semgrep/js-ts/js-innerhtml-assignment.yml (own snippets).
import DOMPurify from "dompurify";
const EMPTY_STATE = "<p>Nothing here</p>";

export function a(box: HTMLElement, note: string) {
  // ruleid: js-innerhtml-assignment
  box.innerHTML = note;
}

export function b(box: HTMLElement, name: string) {
  // ruleid: js-innerhtml-assignment
  box.innerHTML = `<b>${name}</b>`;
}

export function c(ref: { current: HTMLElement | null }, html: string) {
  // ruleid: js-innerhtml-assignment
  ref.current!.innerHTML = html;
}

export function d(box: HTMLElement, html: string) {
  // ruleid: js-innerhtml-assignment
  box.insertAdjacentHTML("beforeend", html);
}

export function okLiteral(box: HTMLElement) {
  // ok: js-innerhtml-assignment
  box.innerHTML = "";
  // ok: js-innerhtml-assignment
  box.innerHTML = EMPTY_STATE;
}

export function okSanitized(box: HTMLElement, html: string) {
  // ok: js-innerhtml-assignment
  box.innerHTML = DOMPurify.sanitize(html);
}

export function okText(box: HTMLElement, note: string) {
  // ok: js-innerhtml-assignment
  box.textContent = note;
}
