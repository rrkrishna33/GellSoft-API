// Needs an empty-or-disposable database: put DATABASE_URL in .env.test, run
// "node --env-file=.env.test scripts/migrate.js" once, then "npm test".
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { hashKey, newKey } from '../src/auth.js';

describe('production', { skip: !process.env.DATABASE_URL && 'DATABASE_URL is not set' }, () => {
  const id = `TEST-${process.pid}`;
  const key = newKey();
  let app;

  before(async () => {
    app = await buildApp({ logger: false });
    await pool.query('INSERT INTO devices (device_id, key_hash) VALUES ($1, $2)', [id, hashKey(key)]);
  });

  after(async () => {
    await pool.query('DELETE FROM production WHERE device_id = $1', [id]);
    await pool.query('DELETE FROM devices WHERE device_id = $1', [id]);
    await app.close();
    await pool.end();
  });

  const send = (payload, headers = { 'x-api-key': key }) =>
    app.inject({ method: 'POST', url: '/v1/production', headers, payload });

  const stored = async () =>
    (
      await pool.query('SELECT production_count FROM production WHERE device_id = $1 ORDER BY id', [id])
    ).rows.map((r) => Number(r.production_count));

  it('stores what is sent, with or without device_id', async () => {
    const first = await send({ device_id: id, production_count: 1520 });
    assert.equal(first.statusCode, 201);
    assert.equal(first.json().device_id, id);
    assert.equal(first.json().production_count, 1520);
    assert.equal((await send({ production_count: '1521' })).statusCode, 201);
    assert.deepEqual(await stored(), [1520, 1521]);
  });

  it('refuses bad data and stores nothing', async () => {
    const count = (await stored()).length;
    for (const bad of [{}, { production_count: -1 }, { production_count: 1.5 }, { production_count: null },
      { production_count: true }, { production_count: 'abc' }]) {
      assert.equal((await send(bad)).statusCode, 400, JSON.stringify(bad));
    }
    assert.equal((await send({ device_id: 'someone-else', production_count: 1 })).statusCode, 403);
    assert.equal((await stored()).length, count);
  });

  it('refuses missing, wrong and revoked keys', async () => {
    assert.equal((await send({ production_count: 1 }, {})).statusCode, 401);
    assert.equal((await send({ production_count: 1 }, { 'x-api-key': 'nope' })).statusCode, 401);
    await pool.query('UPDATE devices SET revoked_at = CURRENT_TIMESTAMP WHERE device_id = $1', [id]);
    assert.equal((await send({ production_count: 1 })).statusCode, 401);
  });
});
