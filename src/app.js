import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { pool } from './db.js';
import productionRoutes from './routes/production.js';
import dashboardRoutes from './routes/dashboard.js';

export async function buildApp({ logger = true } = {}) {
  // Behind Caddy on the same machine: trust its forwarded client IP, nobody else's.
  const app = Fastify({ logger, trustProxy: '127.0.0.1', bodyLimit: 4096 });

  await app.register(helmet);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true };
  });

  // One line per module.
  await app.register(productionRoutes, { prefix: '/v1' });
  await app.register(dashboardRoutes);

  return app;
}
