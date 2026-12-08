const axios = require('axios');

async function lookup(id) {
  const { data } = await axios.get(`https://crm.example.com/people/${id}`);
  return data;
}

module.exports = { lookup };
