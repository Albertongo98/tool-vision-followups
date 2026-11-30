// src/measurementIngest.js
// Puente AutoVISION (TCP) → plataforma real. Hermano de frameIngest.js:
// recibe la lectura cruda que ya arma ftp_bridge.js conectándose él mismo
// a la cámara (nunca este servicio — la cámara solo es alcanzable desde la
// red de planta) y la encola. El envío real a la plataforma pasa agrupado
// en lotes (MEASUREMENT_BATCH, contrato acordado con
// collect_quality_measurements) vía measurementBatchService.flushMeasurementBatch(),
// no aquí — así un pico de fotos no dispara un evento por cada una.
import { enqueueMeasurement } from './services/measurementBatchService.js';

async function readJsonBody (req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export async function handleMeasurementUpload (req, res) {
  if (req.method !== 'POST') {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }

  let reading;
  try {
    reading = await readJsonBody(req);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'cuerpo inválido — manda JSON' }));
  }

  if (!reading.source || !reading.fields || typeof reading.fields.value === 'undefined') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'falta source/fields en la lectura — ¿viene de AutoVisionTcpMeasurementConnector#readMeasurement()?' }));
  }

  const readingId = await enqueueMeasurement(reading);

  res.writeHead(202, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    message: 'Medición encolada — se publica agrupada en el próximo MEASUREMENT_BATCH.',
    readingId
  }, null, 2));
}
