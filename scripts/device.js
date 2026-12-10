// Manage the machines allowed to send data. Run on the server.
//   node --env-file=.env scripts/device.js add ESP32-01       new device, prints its key once
//   node --env-file=.env scripts/device.js newkey ESP32-01    replace a lost or leaked key
//   node --env-file=.env scripts/device.js revoke ESP32-01    stop accepting its data
//   node --env-file=.env scripts/device.js list
import { pool } from '../src/db.js';
import { hashKey, newKey } from '../src/auth.js';

const [command, deviceId] = process.argv.slice(2);

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function showKey(key) {
  console.log(`Key for ${deviceId} (shown only now, put it in secrets.h):\n${key}`);
}

try {
  if (command === 'list') {
    const { rows } = await pool.query(
      'SELECT device_id, created_at::text, last_seen::text, revoked_at::text FROM devices ORDER BY device_id'
    );
    console.table(rows);
  } else if (!['add', 'newkey', 'revoke'].includes(command) || !deviceId || deviceId.length > 50) {
    fail('usage: device.js add|newkey|revoke <device id, up to 50 characters>   or   device.js list');
  } else if (command === 'add') {
    const key = newKey();
    const { rowCount } = await pool.query(
      'INSERT INTO devices (device_id, key_hash) VALUES ($1, $2) ON CONFLICT (device_id) DO NOTHING',
      [deviceId, hashKey(key)]
    );
    if (rowCount) showKey(key);
    else fail(`${deviceId} already exists. Use "newkey" to replace its key.`);
  } else if (command === 'newkey') {
    const key = newKey();
    const { rowCount } = await pool.query(
      'UPDATE devices SET key_hash = $2, revoked_at = NULL WHERE device_id = $1',
      [deviceId, hashKey(key)]
    );
    if (rowCount) showKey(key);
    else fail(`${deviceId} does not exist. Use "add".`);
  } else {
    const { rowCount } = await pool.query(
      'UPDATE devices SET revoked_at = CURRENT_TIMESTAMP WHERE device_id = $1 AND revoked_at IS NULL',
      [deviceId]
    );
    if (rowCount) console.log(`${deviceId} revoked`);
    else fail(`${deviceId} not found or already revoked`);
  }
} finally {
  await pool.end();
}
