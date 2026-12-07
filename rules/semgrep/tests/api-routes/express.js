// Test cases for phase2/rules/semgrep/api-routes/express.yml (NOT RUN YET; see phase2/integration/c1-rules-api-routes.md).
// Every match of every rule in the file must be annotated (semgrep --test compares per rule id).
// An annotation comment applies to the line directly below it.
'use strict';
// ruleid: api-route-js-framework-import
const express = require('express');
// ruleid: api-route-js-import-require
const productsRouter = require('./src/routes/products');
// ruleid: api-route-js-import-require
const adminRouter = require('./src/routes/admin');
// ok: api-route-js-import-require
const config = require('config');
// ok: api-route-js-import-require
const { listProducts } = require('./src/handlers');

const app = express();
const router = express.Router();
const PATH_CONST = '/dynamic';

// ruleid: api-route-express-plain
app.get('/', (req, res) => {
  res.send('ok');
});

// ruleid: api-route-express-plain
router.post('/discount', handleDiscount);

// ruleid: api-route-express-middleware
router.delete('/items/:id', requireAuth, (req, res) => {
  res.sendStatus(204);
});

// ruleid: api-route-express-middleware
app.put('/items/:id', validateBody, requireAuth, handler);

// ruleid: api-route-express-dynamic
app.get(PATH_CONST, (req, res) => {
  res.send('dynamic');
});

// ruleid: api-route-express-dynamic
router.post('/' + 'x'.repeat(2), async (req, res) => {
  res.send('dynamic');
});

// ruleid: api-route-express-chain
router.route('/orders').get(listOrders);

// ruleid: api-route-express-chain
router.route('/orders/:id').get(getOrder).put(updateOrder);

// ruleid: api-route-express-mount
app.use('/products', productsRouter);

// ruleid: api-route-express-mount-middleware
app.use('/admin', requireAuth, adminRouter);

// ruleid: api-route-express-use-auth
app.use(requireAuth);

// ruleid: api-route-express-use-auth
app.use(passport.authenticate('jwt'));

// ok: api-route-express-mount
app.use(express.urlencoded({ extended: false }));

// ---- look-alikes that must NOT be reported ----

const cache = new Map();
// ok: api-route-express-plain
cache.get('key', 'fallback');

// ok: api-route-express-plain
axios.get('/users', { timeout: 1000 });

// ok: api-route-express-dynamic
httpClient.get(url, (err, res) => {});

// ok: api-route-express-plain
const host = req.get('Host', 'x');

// ok: api-route-express-plain
const port = app.get('port');
