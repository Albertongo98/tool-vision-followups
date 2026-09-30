// src/frameIngest.js
// Puente cámara/FTP local → plataforma real.
// /frames (uso normal): sube la foto a storage propio y publica un
// FRAME_CAPTURED de verdad a la plataforma — el ciclo normal de poll.js lo
// recoge en su próxima vuelta y corre el handler real, exactamente igual que
// cualquier otro evento del bus. NO se salta el bus ni corre el handler
// directo — así el estado del dashboard, el cursor y la trazabilidad quedan
// consistentes con el resto del sistema.
// /frames?asTemplate=true (deliberado, no automático): esta foto se vuelve
// el template de referencia — nunca pasa solo porque "llegó primero".
import { randomUUID } from 'crypto';
import { createTemplate, activateTemplate } from './services/visionTemplateService.js';
import { writeBuffer } from './services/storageRefService.js';
import { publishRootEvent } from './platformClient.js';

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

export async function handleFrameUpload (req, res, url) {
  if (req.method !== 'POST') {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }

  const productCode = url.searchParams.get('productCode') || 'HEYCO-TEST';
  const operationId = url.searchParams.get('operationId') || 'OP-1';
  const stationId = url.searchParams.get('stationId') || 'FTP-TEST';
  const lineId = url.searchParams.get('lineId') || 'LINE-1';
  const frameId = url.searchParams.get('frameId') || `FRAME-${randomUUID()}`;
  const asTemplate = url.searchParams.get('asTemplate') === 'true';

  const buffer = await readBody(req);
  if (buffer.length === 0) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'cuerpo vacío — manda la imagen como body crudo del POST' }));
  }

  const ext = extFromContentType(req.headers['content-type']);
  const combo = { productCode, operationId, stationId, lineId };

  if (asTemplate) {
    const imageRef = `storage://vision/templates/ftp-${randomUUID()}.${ext}`;
    await writeBuffer(imageRef, buffer);
    const template = await createTemplate({ ...combo, imageRef });
    await activateTemplate(template.id);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      message: 'Template registrado y activado a propósito (asTemplate=true).',
      templateId: template.id,
      version: template.version,
      combo
    }, null, 2));
  }

  const imageRef = `storage://vision/frames/ftp-${randomUUID()}.${ext}`;
  await writeBuffer(imageRef, buffer);

  const event = {
    event: { type: 'FRAME_CAPTURED', category: 'quality', severity: 'low' },
    asset: { asset_id: stationId, asset_type: 'inspection_station' },
    data: { ...combo, partId: `PART-${frameId}`, batchId: 'BATCH-FTP-TEST', frameId, imageRef }
  };

  const published = await publishRootEvent(event, 'ftp_bridge', '1.0.0');

  res.writeHead(202, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    message: 'FRAME_CAPTURED publicado al bus real — se procesará en el próximo ciclo de poll (unos segundos).',
    correlationId: published.correlation_id,
    publishedToCore: { status: published.status, seq: published.seq }
  }, null, 2));
}
