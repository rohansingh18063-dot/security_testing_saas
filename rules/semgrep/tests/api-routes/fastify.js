// Test cases for phase2/rules/semgrep/api-routes/fastify.yml (NOT RUN YET).
// Shorthand routes (fastify.get(...)) are tested in express.js because express.yml matches them.
const fastify = require('fastify')();

// ruleid: api-route-fastify-route-object
fastify.route({ method: 'POST', url: '/users', handler: createUser });

// ruleid: api-route-fastify-route-object
fastify.route({ url: '/health', method: ['GET', 'HEAD'], handler: health });

// ruleid: api-route-fastify-route-object
fastify.route({ method: 'DELETE', path: '/users/:id', handler: removeUser });

// ruleid: api-route-fastify-auth-hook
const guarded = { preHandler: fastify.authenticate };

// ok: api-route-fastify-auth-hook
const plain = { preHandler: logRequest };

// ruleid: api-route-fastify-register-prefix
fastify.register(usersPlugin, { prefix: '/v1' });

// ok: api-route-fastify-register-prefix
fastify.register(corsPlugin, { origin: true });

// ok: api-route-fastify-route-object
client.route({ method: 'POST', url: someVariable });
