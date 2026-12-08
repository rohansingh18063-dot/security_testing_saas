async function getRates() {
  const res = await fetch('https://rates.example.com/v1/latest', { signal: AbortSignal.timeout(5000) });
  return res.json();
}

module.exports = { getRates };
