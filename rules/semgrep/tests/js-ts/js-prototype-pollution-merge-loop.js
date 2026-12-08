// Test cases for rules/semgrep/js-ts/js-prototype-pollution-merge-loop.yml (own snippets).
function deepFill(dst, src) {
  // ruleid: js-prototype-pollution-merge-loop
  for (const key in src) {
    if (typeof src[key] === "object" && src[key] !== null) {
      dst[key] = deepFill(dst[key] || {}, src[key]);
    } else {
      dst[key] = src[key];
    }
  }
  return dst;
}

function flatCopy(dst, src) {
  // ok: js-prototype-pollution-merge-loop
  for (const key in src) {
    dst[key] = src[key];
  }
  return dst;
}

function sumValues(src) {
  let total = 0;
  // ok: js-prototype-pollution-merge-loop
  for (const key in src) {
    total += src[key];
  }
  return total;
}
