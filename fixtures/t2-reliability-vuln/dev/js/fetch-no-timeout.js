async function getRates() {
  const res = await fetch('https://rates.example.com/v1/latest');
  return res.json();
}

module.exports = { getRates };
