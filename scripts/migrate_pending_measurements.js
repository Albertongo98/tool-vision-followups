// scripts/migrate_pending_measurements.js
// Migración puntual: crea pending_measurements (cola durable para
// MEASUREMENT_BATCH). Igual que con followup_tasks, CREATE TABLE IF NOT
// EXISTS en db/init.sql no alcanza por sí solo a una base ya desplegada.
//
// Local:       node scripts/migrate_pending_measurements.js
// Producción:  railway run --service inspect-product-quality -- node scripts/migrate_pending_measurements.js
import 'dotenv/config';
import pool from '../src/db/index.js';

await pool.query(`
  CREATE TABLE IF NOT EXISTS pending_measurements (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      reading_id TEXT NOT NULL UNIQUE,
      measurement JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      flushed_at TIMESTAMPTZ
  )
`);
await pool.query(`
  CREATE INDEX IF NOT EXISTS idx_pending_measurements_unflushed
      ON pending_measurements (created_at) WHERE flushed_at IS NULL
`);
console.log('migración aplicada: tabla pending_measurements lista');
await pool.end();
