// Uses the same disposable database as production.test.js.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { parseShiftStarts } from '../src/routes/dashboard.js';

describe('dashboard', { skip: !process.env.DATABASE_URL && 'DATABASE_URL is not set' }, () => {
  const id = `DASH-${process.pid}`;
  const live = `LIVE-${process.pid}`;
  const login = { authorization: `Basic ${Buffer.from('admin:test-password-123').toString('base64')}` };
  let app;

  before(async () => {
    process.env.DASHBOARD_USER = 'admin';
    process.env.DASHBOARD_PASSWORD = 'test-password-123';
    process.env.SHIFT_STARTS = '0'; // one shift starting at midnight, so it matches today
    app = await buildApp({ logger: false });
    await pool.query('INSERT INTO devices (device_id, key_hash, label) VALUES ($1, $2, $3)', [id, `hash-${id}`, 'Offset Press']);
    await pool.query('INSERT INTO devices (device_id, key_hash) VALUES ($1, $2)', [live, `hash-${live}`]);
    // Still counting 20 seconds ago, so it is running.
    await pool.query(
      `INSERT INTO production (device_id, production_count, recorded_at) VALUES
         ($1, 100, LOCALTIMESTAMP - INTERVAL '5 minutes'), ($1, 110, LOCALTIMESTAMP - INTERVAL '20 seconds')`,
      [live]
    );
    // Yesterday ended at 100. Today: 130, 150, restart at 0, then 5 => 30 + 20 + 0 + 5.
    await pool.query(
      `INSERT INTO production (device_id, production_count, recorded_at) VALUES
         ($1, 90, CURRENT_DATE - INTERVAL '2 hours'),
         ($1, 100, CURRENT_DATE - INTERVAL '1 hour'),
         ($1, 130, CURRENT_DATE + INTERVAL '1 second'),
         ($1, 150, CURRENT_DATE + INTERVAL '2 seconds'),
         ($1, 0, CURRENT_DATE + INTERVAL '3 seconds'),
         ($1, 5, CURRENT_DATE + INTERVAL '4 seconds')`,
      [id]
    );
  });

  after(async () => {
    for (const device of [id, live]) {
      await pool.query('DELETE FROM production WHERE device_id = $1', [device]);
      await pool.query('DELETE FROM devices WHERE device_id = $1', [device]);
    }
    await app.close();
    await pool.end();
  });

  const get = (url, headers = login) => app.inject({ method: 'GET', url, headers });

  it('needs the password for every part', async () => {
    for (const url of ['/', '/dashboard', '/dashboard/app.js', '/dashboard/data']) {
      const res = await get(url, {});
      assert.equal(res.statusCode, 401, url);
      assert.match(res.headers['www-authenticate'], /^Basic /);
    }
    const wrong = { authorization: `Basic ${Buffer.from('admin:wrong').toString('base64')}` };
    assert.equal((await get('/dashboard/data', wrong)).statusCode, 401);
  });

  it('shows the page and the figures', async () => {
    assert.match((await get('/dashboard')).body, /Production Overview/);
    const data = (await get('/dashboard/data')).json();
    const device = data.devices.find((d) => d.device_id === id);
    assert.equal(device.production_count, 5);
    assert.equal(device.produced_today, 55);
    assert.equal(device.hourly.length, 24);
    assert.equal(device.hourly[0], 55);
    assert.equal(device.hourly[1], 0);
    assert.equal(device.produced_shift, 55);
    assert.equal(device.produced_hour, device.hourly[data.hour]);
    assert.equal(device.label, 'Offset Press');
    assert.equal(data.title, 'TrackPro');
    assert.equal(data.unit, 'Sheets');
    assert.deepEqual(data.shift, { name: 'Shift 1', from: '00:00', to: '00:00' });
    assert.ok(data.readings.some((r) => r.device_id === id && r.production_count === 150));
  });

  it('knows which machine is still counting', async () => {
    const data = (await get('/dashboard/data')).json();
    const running = data.devices.find((d) => d.device_id === live);
    assert.ok(running.increase_ago >= 15 && running.increase_ago <= 60, running.increase_ago);
    assert.ok(running.seconds_ago <= 60);
    const earlier = data.devices.find((d) => d.device_id === id);
    assert.equal(earlier.increase_ago, null); // nothing in the last 10 minutes
  });

  it('works out the shift from the hours given', () => {
    assert.deepEqual(parseShiftStarts('6,14,22'), [6, 14, 22]);
    assert.deepEqual(parseShiftStarts(' 18 , 6,6'), [6, 18]);
    assert.deepEqual(parseShiftStarts('banana,25,-1'), [6, 14, 22]);
    assert.deepEqual(parseShiftStarts(undefined), [6, 14, 22]);
  });

  it('limits password guessing', async () => {
    let last;
    for (let i = 0; i < 130; i++) last = await get('/dashboard', {});
    assert.equal(last.statusCode, 429);
  });
});
