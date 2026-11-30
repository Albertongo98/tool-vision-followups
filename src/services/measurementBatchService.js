// src/services/measurementBatchService.js
// Cola durable + agrupado en lotes para MEASUREMENT_BATCH, contrato acordado
// con collect_quality_measurements (ver CONTRACTS.md §1.1 y
// visionMeasurementBatchSchema.js que César compartió). El lote es una
// unidad de transporte, no de calidad: cada lectura conserva el contrato
// crudo v2 completo (plcRawMeasurementSchema, variante vision_camera).
import { randomUUID } from 'crypto';
import pool from '../db/index.js';
import { publishRootEvent } from '../platformClient.js';

// Convierte lo que ya devuelve AutoVisionTcpMeasurementConnector#readMeasurement()
// a la forma exacta que pide el contrato crudo v2. Solo válido hoy para
// outputMode "measurement_line" — en AV1, diagnostics.camera no trae
// raw_response/cycle_id_source/etc. (pendiente si algún día se usa AV1).
export function toRawMeasurementV2 (reading) {
  const camera = reading.diagnostics?.camera || {};
  return {
    schema_version: '2.0.0',
    source_protocol: reading.source.type,
    source_type: 'vision_camera',
    site_id: reading.source.site_id,
    controller_id: reading.source.controller_id,
    cycle_id: reading.fields.cycle_id,
    part_id: reading.fields.part_id,
    lot_id: reading.fields.lot_id,
    characteristic_id: reading.fields.characteristic_id,
    instrument_id: reading.fields.instrument_id,
    value: reading.fields.value,
    received_at: reading.received_at,
    acquisition: {
      output_contract: camera.output_contract,
      raw_response: camera.raw_response,
      cycle_id_source: camera.cycle_id_source,
      result_code_source: camera.result_code_source,
      job_calibration_source: camera.job_calibration_source,
      measurement_unit: camera.measurement_unit
    },
    vision: {
      status: reading.fields.vision.status,
      result_code: reading.fields.vision.result_code,
      result_code_value: reading.fields.vision.result_code_value,
      job_id: reading.fields.vision.job_id,
      job_version: reading.fields.vision.job_version,
      calibration_id: reading.fields.vision.calibration_id,
      calibration_version: reading.fields.vision.calibration_version,
      image_reference: reading.fields.vision.image_reference
    }
  };
}

// Encola una lectura ya recibida — rápido y durable, el envío del lote pasa
// aparte en flushMeasurementBatch(). reading_id estable y único por lectura
// (idempotencia del lado de collect_quality_measurements).
export async function enqueueMeasurement (reading) {
  const readingId = `READING-${randomUUID()}`;
  const measurement = toRawMeasurementV2(reading);
  await pool.query(
    'INSERT INTO pending_measurements (reading_id, measurement) VALUES ($1, $2)',
    [readingId, JSON.stringify(measurement)]
  );
  return readingId;
}

// Junta lo pendiente (hasta 500, el máximo del contrato) y lo publica como
// un solo MEASUREMENT_BATCH. No hace nada si no hay nada pendiente — el
// contrato exige mínimo 1 lectura, nunca lotes vacíos.
export async function flushMeasurementBatch () {
  const { rows } = await pool.query(
    `SELECT id, reading_id, measurement, created_at FROM pending_measurements
     WHERE flushed_at IS NULL ORDER BY created_at ASC LIMIT 500`
  );
  if (rows.length === 0) return null;

  const windowStart = rows[0].created_at.toISOString();
  const windowEnd = new Date().toISOString();
  const batchId = `BATCH-${randomUUID()}`;

  const event = {
    event: { type: 'MEASUREMENT_BATCH', category: 'quality', severity: 'low' },
    asset: { asset_id: rows[0].measurement.controller_id || 'FTP-TEST', asset_type: 'inspection_station' },
    data: {
      schema_version: '1.0.0',
      batch_id: batchId,
      window_start: windowStart,
      window_end: windowEnd,
      readings: rows.map((r) => ({ reading_id: r.reading_id, measurement: r.measurement }))
    }
  };

  const published = await publishRootEvent(event, 'ftp_bridge', '1.0.0');

  await pool.query(
    'UPDATE pending_measurements SET flushed_at = NOW() WHERE id = ANY($1)',
    [rows.map((r) => r.id)]
  );

  return { batchId, readings: rows.length, seq: published.seq };
}
