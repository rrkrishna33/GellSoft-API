import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pool } from '../db.js';

const MIN_PASSWORD = 12;
const digest = (text) => createHash('sha256').update(text).digest();

// The latest reading and today's production for every registered device.
// Today's production adds up the increases since the last reading before midnight,
// so a counter that restarts from zero does not give a negative total.
const DEVICES = `
  SELECT d.device_id,
         d.revoked_at IS NOT NULL AS revoked,
         l.production_count,
         l.recorded_at::text,
         extract(epoch FROM LOCALTIMESTAMP - l.recorded_at)::int AS seconds_ago,
         t.produced_today
  FROM devices d
  LEFT JOIN LATERAL (
    SELECT production_count, recorded_at FROM production
    WHERE device_id = d.device_id ORDER BY recorded_at DESC, id DESC LIMIT 1
  ) l ON true
  LEFT JOIN LATERAL (
    SELECT sum(greatest(production_count - previous, 0)) AS produced_today
    FROM (
      SELECT production_count, recorded_at, lag(production_count) OVER (ORDER BY recorded_at, id) AS previous
      FROM (
        (SELECT id, production_count, recorded_at FROM production
         WHERE device_id = d.device_id AND recorded_at < CURRENT_DATE
         ORDER BY recorded_at DESC, id DESC LIMIT 1)
        UNION ALL
        SELECT id, production_count, recorded_at FROM production
        WHERE device_id = d.device_id AND recorded_at >= CURRENT_DATE
      ) rows
    ) steps
    WHERE recorded_at >= CURRENT_DATE
  ) t ON true
  ORDER BY d.device_id`;

const READINGS = `
  SELECT id, device_id, production_count, recorded_at::text
  FROM production ORDER BY id DESC LIMIT 50`;

// pg returns BIGINT and NUMERIC as strings.
const number = (value) => (value === null ? null : Number(value));

export default async function dashboardRoutes(app) {
  const user = process.env.DASHBOARD_USER || 'admin';
  const password = process.env.DASHBOARD_PASSWORD || '';
  if (password.length < MIN_PASSWORD) {
    app.log.warn(`dashboard is off: set DASHBOARD_PASSWORD (at least ${MIN_PASSWORD} characters)`);
    return;
  }
  const expected = digest(`${user}:${password}`);

  // preParsing runs after the rate limiter, so password guessing is limited too.
  app.addHook('preParsing', async (req, reply) => {
    const match = /^Basic (.+)$/i.exec(req.headers.authorization ?? '');
    const given = match ? Buffer.from(match[1], 'base64').toString() : '';
    if (!timingSafeEqual(digest(given), expected)) {
      return reply
        .code(401)
        .header('www-authenticate', 'Basic realm="GellSoft dashboard", charset="UTF-8"')
        .send({ error: 'login required' });
    }
  });

  const folder = new URL('../../public/', import.meta.url);
  const page = await readFile(new URL('dashboard.html', folder), 'utf8');
  const script = await readFile(new URL('dashboard.js', folder), 'utf8');
  const limit = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

  app.get('/', limit, async (req, reply) => reply.redirect('/dashboard'));
  app.get('/dashboard', limit, async (req, reply) => reply.type('text/html; charset=utf-8').send(page));
  app.get('/dashboard/app.js', limit, async (req, reply) =>
    reply.type('text/javascript; charset=utf-8').send(script)
  );

  app.get('/dashboard/data', limit, async (req, reply) => {
    const [devices, readings] = await Promise.all([pool.query(DEVICES), pool.query(READINGS)]);
    reply.header('cache-control', 'no-store');
    return {
      devices: devices.rows.map((d) => ({
        ...d,
        production_count: number(d.production_count),
        produced_today: number(d.produced_today) ?? 0,
      })),
      readings: readings.rows.map((r) => ({
        ...r,
        id: Number(r.id),
        production_count: Number(r.production_count),
      })),
    };
  });
}
