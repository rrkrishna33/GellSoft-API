-- Machines allowed to send data. Only the SHA-256 of each key is stored.
CREATE TABLE devices (
    device_id VARCHAR(50) PRIMARY KEY,
    key_hash  TEXT NOT NULL UNIQUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_seen  TIMESTAMP,
    revoked_at TIMESTAMP
);

-- Production counts sent by ESP32 relay counters.
CREATE TABLE production (
    id BIGSERIAL PRIMARY KEY,
    device_id VARCHAR(50) NOT NULL,
    production_count BIGINT NOT NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX production_device_idx
    ON production (device_id, recorded_at DESC);
