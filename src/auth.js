import { createHash, randomBytes } from 'node:crypto';
import { pool } from './db.js';

export const hashKey = (key) => createHash('sha256').update(key).digest('hex');
export const newKey = () => `gs_${randomBytes(32).toString('base64url')}`;

// preHandler: the x-api-key header identifies the device. Sets req.deviceId.
export async function requireDevice(req, reply) {
  const key = req.headers['x-api-key'];
  if (!key) return reply.code(401).send({ error: 'missing API key' });
  const { rows } = await pool.query('SELECT device_id FROM devices WHERE key_hash = $1 AND revoked_at IS NULL', [
    hashKey(key),
  ]);
  if (!rows.length) return reply.code(401).send({ error: 'invalid API key' });
  req.deviceId = rows[0].device_id;
}
