import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pool } from '../db.js';

const MIN_PASSWORD = 12;
const digest = (text) => createHash('sha256').update(text).digest();

// The latest reading of every registered device.
const DEVICES = `
  SELECT d.device_id,
         d.revoked_at IS NOT NULL AS revoked,
         l.production_count,
         l.recorded_at::text,
         extract(epoch FROM LOCALTIMESTAMP - l.recorded_at)::int AS seconds_ago
  FROM devices d
  LEFT JOIN LATERAL (
    SELECT production_count, recorded_at FROM production
    WHERE device_id = d.device_id ORDER BY recorded_at DESC, id DESC LIMIT 1
  ) l ON true
  ORDER BY d.device_id`;

// What each device produced in each hour of today. Each reading adds the increase
// since the one before it (the last reading before midnight for the first), so a
// counter that restarts from zero does not give a negative total.
const HOURLY = `
  SELECT d.device_id, h.hour, h.produced
  FROM devices d
  CROSS JOIN LATERAL (
    SELECT extract(hour FROM recorded_at)::int AS hour,
           sum(greatest(production_count - previous, 0)) AS produced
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
    GROUP BY 1
  ) h`;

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
    const [devices, hourly, readings] = await Promise.all([
      pool.query(DEVICES),
      pool.query(HOURLY),
      pool.query(READINGS),
    ]);
    const hours = new Map(devices.rows.map((d) => [d.device_id, new Array(24).fill(0)]));
    for (const row of hourly.rows) hours.get(row.device_id)[row.hour] = number(row.produced);

    reply.header('cache-control', 'no-store');
    return {
      devices: devices.rows.map((d) => {
        const perHour = hours.get(d.device_id);
        return {
          ...d,
          production_count: number(d.production_count),
          hourly: perHour,
          produced_today: perHour.reduce((sum, n) => sum + n, 0),
        };
      }),
      readings: readings.rows.map((r) => ({
        ...r,
        id: Number(r.id),
        production_count: Number(r.production_count),
      })),
    };
  });
}
