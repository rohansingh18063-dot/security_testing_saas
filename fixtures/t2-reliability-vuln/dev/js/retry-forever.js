async function callWithRetry(fn) {
  while (true) {
    try {
      return await fn();
    } catch (err) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

module.exports = { callWithRetry };
