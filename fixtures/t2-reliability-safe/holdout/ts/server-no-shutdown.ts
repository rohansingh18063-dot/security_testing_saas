import http from 'http';
import { app } from './app';

const server = http.createServer(app);
server.listen(8080);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
