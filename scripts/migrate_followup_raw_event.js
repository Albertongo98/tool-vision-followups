// scripts/migrate_followup_raw_event.js
// Migración puntual (idempotente): agrega source_event_type/raw_event a
// followup_tasks. CREATE TABLE IF NOT EXISTS en db/init.sql nunca altera una
// tabla que ya existe, así que una base ya creada (local o de producción)
// necesita este ALTER aparte — mismo problema que ya pasó con image_ref.
//
// Local:       node scripts/migrate_followup_raw_event.js
// Producción:  railway run --service automate-followups -- node scripts/migrate_followup_raw_event.js
import 'dotenv/config';
import pool from '../src/db/index.js';

await pool.query('ALTER TABLE followup_tasks ADD COLUMN IF NOT EXISTS source_event_type TEXT');
await pool.query('ALTER TABLE followup_tasks ADD COLUMN IF NOT EXISTS raw_event JSONB');
console.log('migración aplicada: source_event_type, raw_event en followup_tasks');
await pool.end();
