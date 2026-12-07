'use strict';
// Central configuration for the shop (fixture).
module.exports = {
  port: process.env.PORT || 3000,
  dbFile: process.env.DB_FILE || './shop.db',
  // FAKE value, made up for scanner testing
  jwtSecret: 'fake-jwt-signing-secret-9f8e7d6c5b4a39281706f5e4d3c2b1a0',
  tokenTtlSeconds: 3600,
};
