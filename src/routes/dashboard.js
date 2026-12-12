import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pool } from '../db.js';

const MIN_PASSWORD = 12;
const digest = (text) => createHash('sha256').update(text).digest();

// The latest reading of every registered device, and how long ago its count last went up.
const DEVICES = `
  SELECT d.device_id, d.label,
         d.revoked_at IS NOT NULL AS revoked,
         l.production_count,
         l.recorded_at::text,
         extract(epoch FROM LOCALTIMESTAMP - l.recorded_at)::int AS seconds_ago,
         r.increase_ago
  FROM devices d
  LEFT JOIN LATERAL (
    SELECT production_count, recorded_at FROM production
    WHERE device_id = d.device_id ORDER BY recorded_at DESC, id DESC LIMIT 1
  ) l ON true
  LEFT JOIN LATERAL (
    SELECT extract(epoch FROM LOCALTIMESTAMP - max(recorded_at))::int AS increase_ago
    FROM (
      SELECT recorded_at, production_count - lag(production_count) OVER (ORDER BY recorded_at, id) AS delta
      FROM production
      WHERE device_id = d.device_id AND recorded_at >= LOCALTIMESTAMP - INTERVAL '10 minutes'
    ) w
    WHERE delta > 0
  ) r ON true
  ORDER BY d.device_id`;

// When the current shift began. $1 is the hours at which shifts start. Before the
// first start of the day, the last shift of yesterday is still running.
const SHIFT = `
  shift AS (
    SELECT COALESCE(
      (SELECT max(CURRENT_DATE + s * INTERVAL '1 hour') FROM unnest($1::int[]) s
       WHERE CURRENT_DATE + s * INTERVAL '1 hour' <= LOCALTIMESTAMP),
      (SELECT CURRENT_DATE - 1 + max(s) * INTERVAL '1 hour' FROM unnest($1::int[]) s)
    ) AS starts
  )`;

const NOW = `
  WITH ${SHIFT}
  SELECT extract(hour FROM starts)::int AS shift_hour, extract(hour FROM LOCALTIMESTAMP)::int AS hour
  FROM shift`;

// What each device produced, by hour, for today and for the current shift. Each reading
// adds the increase since the one before it (the last one before the period for the
// first), so a counter that restarts from zero does not give a negative total.
const STEPS = `
  WITH ${SHIFT}
  SELECT d.device_id, h.today, h.in_shift, h.hour, h.produced
  FROM devices d
  CROSS JOIN shift
  CROSS JOIN LATERAL (
    SELECT recorded_at >= CURRENT_DATE AS today,
           recorded_at >= shift.starts AS in_shift,
           extract(hour FROM recorded_at)::int AS hour,
           sum(greatest(production_count - previous, 0)) AS produced
    FROM (
      SELECT production_count, recorded_at, lag(production_count) OVER (ORDER BY recorded_at, id) AS previous
      FROM (
        (SELECT id, production_count, recorded_at FROM production
         WHERE device_id = d.device_id AND recorded_at < least(CURRENT_DATE::timestamp, shift.starts)
         ORDER BY recorded_at DESC, id DESC LIMIT 1)
        UNION ALL
        SELECT id, production_count, recorded_at FROM production
        WHERE device_id = d.device_id AND recorded_at >= least(CURRENT_DATE::timestamp, shift.starts)
      ) rows
    ) steps
    WHERE recorded_at >= least(CURRENT_DATE::timestamp, shift.starts)
    GROUP BY 1, 2, 3
  ) h`;

const READINGS = `
  SELECT p.id, p.device_id, d.label, p.production_count, p.recorded_at::text
  FROM production p LEFT JOIN devices d USING (device_id)
  ORDER BY p.id DESC LIMIT 50`;

// pg returns BIGINT and NUMERIC as strings.
const number = (value) => (value === null ? null : Number(value));

/** "6,14,22" -> [6, 14, 22]; anything unusable falls back to three 8-hour shifts. */
export function parseShiftStarts(text) {
  const hours = [
    ...new Set(
      String(text ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => /^\d{1,2}$/.test(part))
        .map(Number)
        .filter((hour) => hour <= 23)
    ),
  ].sort((a, b) => a - b);
  return hours.length ? hours : [6, 14, 22];
}

const clock = (hour) => `${String(hour).padStart(2, '0')}:00`;

export default async function dashboardRoutes(app) {
  const user = process.env.DASHBOARD_USER || 'admin';
  const password = process.env.DASHBOARD_PASSWORD || '';
  if (password.length < MIN_PASSWORD) {
    app.log.warn(`dashboard is off: set DASHBOARD_PASSWORD (at least ${MIN_PASSWORD} characters)`);
    return;
  }
  const expected = digest(`${user}:${password}`);
  const title = process.env.DASHBOARD_TITLE || 'TrackPro';
  const unit = process.env.DASHBOARD_UNIT || 'Sheets';
  const starts = parseShiftStarts(process.env.SHIFT_STARTS);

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
    const [devices, steps, now, readings] = await Promise.all([
      pool.query(DEVICES),
      pool.query(STEPS, [starts]),
      pool.query(NOW, [starts]),
      pool.query(READINGS),
    ]);
    const { hour, shift_hour: shiftHour } = now.rows[0];
    const index = starts.indexOf(shiftHour);

    const figures = new Map(
      devices.rows.map((d) => [d.device_id, { hourly: new Array(24).fill(0), today: 0, shift: 0 }])
    );
    for (const row of steps.rows) {
      const f = figures.get(row.device_id);
      const produced = number(row.produced);
      if (row.today) {
        f.hourly[row.hour] += produced;
        f.today += produced;
      }
      if (row.in_shift) f.shift += produced;
    }

    reply.header('cache-control', 'no-store');
    return {
      title,
      unit,
      hour,
      shift: {
        name: `Shift ${index + 1}`,
        from: clock(starts[index]),
        to: clock(starts[(index + 1) % starts.length]),
      },
      devices: devices.rows.map((d) => {
        const f = figures.get(d.device_id);
        return {
          ...d,
          production_count: number(d.production_count),
          hourly: f.hourly,
          produced_today: f.today,
          produced_shift: f.shift,
          produced_hour: f.hourly[hour],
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
