// Uses the same disposable database as production.test.js.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';

describe('dashboard', { skip: !process.env.DATABASE_URL && 'DATABASE_URL is not set' }, () => {
  const id = `DASH-${process.pid}`;
  const login = { authorization: `Basic ${Buffer.from('admin:test-password-123').toString('base64')}` };
  let app;

  before(async () => {
    process.env.DASHBOARD_USER = 'admin';
    process.env.DASHBOARD_PASSWORD = 'test-password-123';
    app = await buildApp({ logger: false });
    await pool.query('INSERT INTO devices (device_id, key_hash) VALUES ($1, $2)', [id, `hash-${id}`]);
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
    await pool.query('DELETE FROM production WHERE device_id = $1', [id]);
    await pool.query('DELETE FROM devices WHERE device_id = $1', [id]);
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
    assert.match((await get('/dashboard')).body, /Latest readings/);
    const data = (await get('/dashboard/data')).json();
    const device = data.devices.find((d) => d.device_id === id);
    assert.equal(device.production_count, 5);
    assert.equal(device.produced_today, 55);
    assert.equal(device.hourly.length, 24);
    assert.equal(device.hourly[0], 55);
    assert.equal(device.hourly[1], 0);
    assert.ok(data.readings.some((r) => r.device_id === id && r.production_count === 150));
  });

  it('limits password guessing', async () => {
    let last;
    for (let i = 0; i < 130; i++) last = await get('/dashboard', {});
    assert.equal(last.statusCode, 429);
  });
});
