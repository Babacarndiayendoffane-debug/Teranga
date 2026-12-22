ALTER TABLE settings
ADD COLUMN memory_enabled INTEGER NOT NULL DEFAULT 0
CHECK (memory_enabled IN (0, 1));
