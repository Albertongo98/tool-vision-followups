// src/measurementIngest.js
// Puente AutoVISION (TCP) → plataforma real. Hermano de frameIngest.js:
// recibe el JSON de medición que ya arma ftp_bridge.js (conectándose él
// mismo a la cámara, nunca este servicio — la cámara solo es alcanzable
// desde la red de planta) y lo publica como MEASUREMENT_CAPTURED real al
// bus, correlacionado por frame_id/cycle_id con el FRAME_CAPTURED de la
// misma foto, en vez de fusionar imagen y medición en un solo evento.
import { publishRootEvent } from './platformClient.js';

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

  let data;
  try {
    data = await readJsonBody(req);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'cuerpo inválido — manda JSON' }));
  }

  if (!data.frame_id || !Array.isArray(data.measurements) || data.measurements.length === 0) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'faltan frame_id o measurements[] en el cuerpo' }));
  }

  const event = {
    event: { type: 'MEASUREMENT_CAPTURED', category: 'quality', severity: 'low' },
    asset: { asset_id: data.station_id || 'FTP-TEST', asset_type: 'inspection_station' },
    data
  };

  const published = await publishRootEvent(event, 'ftp_bridge', '1.0.0');

  res.writeHead(202, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    message: 'MEASUREMENT_CAPTURED publicado al bus real.',
    correlationId: published.correlation_id,
    publishedToCore: { status: published.status, seq: published.seq }
  }, null, 2));
}
