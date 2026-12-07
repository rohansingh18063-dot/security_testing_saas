'use strict';
// Central configuration; all secrets come from the environment.
const apiKey = 'YOUR_API_KEY_HERE'; // documented placeholder, replaced via env

module.exports = {
  port: process.env.PORT || 3000,
  dbFile: process.env.DB_FILE || './shop.db',
  jwtSecret: process.env.JWT_SECRET,
  githubToken: process.env.GITHUB_TOKEN || apiKey,
  storageCredentials: {
    accessKeyId: process.env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY,
    region: process.env.STORAGE_REGION || 'us-east-1',
  },
  tokenTtlSeconds: 3600,
};
