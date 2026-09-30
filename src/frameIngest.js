// src/frameIngest.js
// Prueba real end-to-end: recibe una foto directo por HTTP (en vez de
// esperarla vía FRAME_CAPTURED en el bus) y corre el mismo handler real de
// inspect_product_quality. La primera foto que llega para una combinación
// producto/operación/estación/línea se vuelve el template (auto-bootstrap);
// las siguientes se comparan contra ella.
// ponytail: sin auth, mismo criterio que el dashboard — esto es para probar
// la conexión cámara→FTP→Railway, no para producción tal cual.
import { randomUUID } from 'crypto';
import { createTemplate, activateTemplate, findActiveTemplate } from './services/visionTemplateService.js';
import { writeBuffer } from './services/storageRefService.js';
import * as inspectProductQuality from './tools/inspect_product_quality.js';
import { publish } from './platformClient.js';

function extFromContentType (contentType) {
  if (contentType?.includes('png')) return 'png';
  if (contentType?.includes('bmp')) return 'bmp';
  if (contentType?.includes('tiff')) return 'tif';
  return 'jpg';
}

async function readBody (req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function handleFrameUpload (req, res, url, state) {
  if (req.method !== 'POST') {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }

  const productCode = url.searchParams.get('productCode') || 'HEYCO-TEST';
  const operationId = url.searchParams.get('operationId') || 'OP-1';
  const stationId = url.searchParams.get('stationId') || 'FTP-TEST';
  const lineId = url.searchParams.get('lineId') || 'LINE-1';
  const frameId = url.searchParams.get('frameId') || `FRAME-${randomUUID()}`;

  const buffer = await readBody(req);
  if (buffer.length === 0) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'cuerpo vacío — manda la imagen como body crudo del POST' }));
  }

  const ext = extFromContentType(req.headers['content-type']);
  const combo = { productCode, operationId, stationId, lineId };

  const existingTemplate = await findActiveTemplate(combo);
  if (!existingTemplate) {
    const imageRef = `storage://vision/templates/ftp-${randomUUID()}.${ext}`;
    await writeBuffer(imageRef, buffer);
    const template = await createTemplate({ ...combo, imageRef });
    await activateTemplate(template.id);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      bootstrapped: true,
      message: 'No había template activo para esta combinación — esta foto se volvió el template de referencia.',
      templateId: template.id,
      combo
    }, null, 2));
  }

  const imageRef = `storage://vision/frames/ftp-${randomUUID()}.${ext}`;
  await writeBuffer(imageRef, buffer);

  const event = {
    event_id: randomUUID(),
    timestamp: new Date().toISOString(),
    event: { type: 'FRAME_CAPTURED', category: 'quality', severity: 'low' },
    asset: { asset_id: stationId, asset_type: 'inspection_station' },
    data: { ...combo, partId: `PART-${frameId}`, batchId: 'BATCH-FTP-TEST', frameId, imageRef }
  };

  const s = state?.[inspectProductQuality.meta.id];
  const result = await inspectProductQuality.handler(event);
  if (s) {
    s.eventsProcessed++;
    s.lastEventAt = new Date().toISOString();
  }

  let published = null;
  try {
    published = await publish(result, event, inspectProductQuality.meta.id, inspectProductQuality.meta.version);
  } catch (err) {
    console.error('[frameIngest] error publicando a la plataforma:', err.message);
    if (s) s.lastError = { at: new Date().toISOString(), message: err.message };
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    bootstrapped: false,
    resultEvent: result.event.type,
    data: result.data,
    publishedToCore: published ? { status: published.status, seq: published.seq } : 'error al publicar, ver logs'
  }, null, 2));
}
