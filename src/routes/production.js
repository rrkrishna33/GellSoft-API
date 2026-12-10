import { pool } from '../db.js';
import { requireDevice } from '../auth.js';

const body = {
  type: 'object',
  properties: {
    device_id: { type: 'string', minLength: 1, maxLength: 50 },
    production_count: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  },
  required: ['production_count'],
};

export default async function productionRoutes(app) {
  // preParsing: after the rate limiter, and before reading what was sent.
  app.addHook('preParsing', requireDevice);

  app.post(
    '/production',
    {
      schema: { body },
      // The validator would silently turn null into 0 and true into 1.
      preValidation: async (req, reply) => {
        const count = req.body?.production_count;
        if (count === null || typeof count === 'boolean') {
          return reply.code(400).send({ error: 'production_count must be a whole number' });
        }
      },
    },
    async (req, reply) => {
      // The key decides the device. device_id may be sent, but must match.
      if (req.body.device_id !== undefined && req.body.device_id !== req.deviceId) {
        return reply.code(403).send({ error: 'device_id does not match this key' });
      }

      // recorded_at is returned as text so it reads the same as in the database.
      const { rows } = await pool.query(
        `INSERT INTO production (device_id, production_count)
         VALUES ($1, $2) RETURNING id, device_id, production_count, recorded_at::text`,
        [req.deviceId, req.body.production_count]
      );
      await pool.query('UPDATE devices SET last_seen = CURRENT_TIMESTAMP WHERE device_id = $1', [req.deviceId]);

      // pg returns BIGINT columns as strings.
      const row = rows[0];
      return reply
        .code(201)
        .send({ ...row, id: Number(row.id), production_count: Number(row.production_count) });
    }
  );
}
