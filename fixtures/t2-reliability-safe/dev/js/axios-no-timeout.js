const axios = require('axios');

const crm = axios.create({ baseURL: 'https://crm.example.com', timeout: 5000 });

async function lookup(id) {
  const { data } = await crm.get(`/people/${id}`);
  return data;
}

module.exports = { lookup };
