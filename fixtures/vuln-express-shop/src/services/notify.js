'use strict';
// Posts operational notices to a repository issue (fixture).

// FAKE token, obviously made-up characters; grants no access.
const GITHUB_TOKEN = 'ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0000';

function notifyOps(message) {
  // Real code would call the GitHub API with GITHUB_TOKEN; the fixture just logs.
  console.log('[notify]', message, GITHUB_TOKEN.length);
}

module.exports = { notifyOps };
