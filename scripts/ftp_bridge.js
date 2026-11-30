// scripts/ftp_bridge.js
// Vigila la carpeta local donde cae cada foto (FTP o guardado local de
// AutoVISION), y la manda al endpoint /frames de inspect_product_quality en
// Railway, que publica un FRAME_CAPTURED real al bus de la plataforma.
// Pensado para dejarse corriendo (Task Scheduler) — cada foto ya mandada se
// mueve a una subcarpeta _sent, para no reprocesar todo si el proceso se
// reinicia.
//
// Si AUTOVISION_ENABLED=true, además dispara una medición real por TCP
// contra el controlador AutoVISION (mismo ciclo de captura que la foto,
// correlacionado por frameId) y la manda a /measurements, que la publica
// como MEASUREMENT_CAPTURED — evento separado de FRAME_CAPTURED a propósito
// (ver conversación con César: un solo evento mezclaba dos conceptos con
// timing distinto). Sin esa variable, el script se comporta exactamente
// igual que antes — no hace falta tener la cámara de mediciones conectada
// para seguir mandando fotos.
//
// Uso: node scripts/ftp_bridge.js "C:\ruta\a\la\carpeta\de\FileZilla"
//
// Config opcional por variables de entorno:
//   FRAMES_URL       (default: https://inspect-product-quality-production.up.railway.app/frames)
//   PRODUCT_CODE, OPERATION_ID, STATION_ID, LINE_ID  (default: HEYCO-TEST/OP-1/FTP-TEST/LINE-1)
//
// Config de medición (solo si AUTOVISION_ENABLED=true — todas obligatorias,
// el conector truena con un mensaje claro si falta alguna):
//   AUTOVISION_HOST, AUTOVISION_PORT (default 49211)
//   AUTOVISION_SITE_ID, AUTOVISION_CONTROLLER_ID
//   AUTOVISION_CHARACTERISTIC_ID, AUTOVISION_INSTRUMENT_ID, AUTOVISION_LOT_ID
//   AUTOVISION_JOB_ID, AUTOVISION_JOB_VERSION, AUTOVISION_CALIBRATION_ID, AUTOVISION_CALIBRATION_VERSION
//   AUTOVISION_SUCCESS_CODE (default 0), AUTOVISION_RESULT_CODES (JSON, ej. '{"0":"OK","1":"LOW"}')
//   AUTOVISION_OUTPUT_MODE (AV1 | measurement_line, default measurement_line), AUTOVISION_MEASUREMENT_UNIT (default mm)
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { AutoVisionTcpMeasurementConnector } from '../src/services/measurement/autoVisionTcpMeasurementConnector.js';

const WATCH_DIR = process.argv[2];
if (!WATCH_DIR) {
  console.error('Uso: node scripts/ftp_bridge.js "C:\\ruta\\a\\la\\carpeta\\de\\FileZilla"');
  process.exit(1);
}

const FRAMES_URL = process.env.FRAMES_URL || 'https://inspect-product-quality-production.up.railway.app/frames';
const MEASUREMENTS_URL = FRAMES_URL.replace(/\/frames$/, '/measurements');
const PRODUCT_CODE = process.env.PRODUCT_CODE || 'HEYCO-TEST';
const OPERATION_ID = process.env.OPERATION_ID || 'OP-1';
const STATION_ID = process.env.STATION_ID || 'FTP-TEST';
const LINE_ID = process.env.LINE_ID || 'LINE-1';
const PARAMS = new URLSearchParams({
  productCode: PRODUCT_CODE,
  operationId: OPERATION_ID,
  stationId: STATION_ID,
  lineId: LINE_ID
});

const AUTOVISION_ENABLED = process.env.AUTOVISION_ENABLED === 'true';

function buildMeasurementConnector () {
  return new AutoVisionTcpMeasurementConnector({
    outputMode: process.env.AUTOVISION_OUTPUT_MODE || 'measurement_line',
    measurementUnit: process.env.AUTOVISION_MEASUREMENT_UNIT || 'mm',
    host: process.env.AUTOVISION_HOST,
    port: Number(process.env.AUTOVISION_PORT || 49211),
    siteId: process.env.AUTOVISION_SITE_ID,
    controllerId: process.env.AUTOVISION_CONTROLLER_ID,
    identifiers: {
      partId: PRODUCT_CODE,
      lotId: process.env.AUTOVISION_LOT_ID || 'BATCH-FTP-TEST',
      characteristicId: process.env.AUTOVISION_CHARACTERISTIC_ID,
      instrumentId: process.env.AUTOVISION_INSTRUMENT_ID
    },
    vision: {
      jobId: process.env.AUTOVISION_JOB_ID,
      jobVersion: Number(process.env.AUTOVISION_JOB_VERSION || 1),
      calibrationId: process.env.AUTOVISION_CALIBRATION_ID,
      calibrationVersion: Number(process.env.AUTOVISION_CALIBRATION_VERSION || 1),
      successCode: Number(process.env.AUTOVISION_SUCCESS_CODE || 0),
      resultCodes: JSON.parse(process.env.AUTOVISION_RESULT_CODES || '{"0":"OK"}')
    }
  });
}

// Esquema MEASUREMENT_CAPTURED acordado con César (ver conversación) —
// pendiente su confirmación final de nombres de campo antes de ir a vivo.
async function sendMeasurement (frameId) {
  const connector = buildMeasurementConnector();
  await connector.connect();
  let reading;
  try {
    reading = await connector.readMeasurement();
  } finally {
    await connector.disconnect().catch(() => {});
  }

  const payload = {
    schema_version: '1.0.0',
    capture_id: `CAPTURE-${frameId}`,
    line_id: LINE_ID,
    station_id: STATION_ID,
    operation_id: OPERATION_ID,
    product_code: PRODUCT_CODE,
    frame_id: frameId,
    batch_id: 'BATCH-FTP-TEST',
    measurements: [{
      measurement_id: `MEASUREMENT-${frameId}`,
      characteristic_id: process.env.AUTOVISION_CHARACTERISTIC_ID,
      instrument_id: process.env.AUTOVISION_INSTRUMENT_ID,
      value: reading.fields.value,
      unit: process.env.AUTOVISION_MEASUREMENT_UNIT || 'mm',
      measured_at: reading.received_at,
      status: reading.fields.vision.status
    }],
    source: {
      source_type: 'vision_camera',
      source_protocol: reading.source.type,
      site_id: reading.source.site_id,
      controller_id: reading.source.controller_id,
      cycle_id: reading.fields.cycle_id
    }
  };

  const res = await fetch(MEASUREMENTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const body = await res.json().catch(async () => ({ raw: await res.text() }));
  console.log(`[ftp_bridge] medición ${frameId} -> HTTP ${res.status}`, JSON.stringify(body, null, 2));
}

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff']);
const SENT_DIR = path.join(WATCH_DIR, '_sent');
fs.mkdirSync(SENT_DIR, { recursive: true });
const seen = new Set();

// Espera a que el tamaño del archivo deje de cambiar antes de leerlo — un
// upload FTP en curso dispara eventos de 'change' a medio escribir.
async function waitUntilStable (filePath, { intervalMs = 300, stableChecks = 2 } = {}) {
  let lastSize = -1;
  let stableCount = 0;
  while (stableCount < stableChecks) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    let size;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      return false; // el archivo desapareció (ej. FileZilla lo movió) — se descarta
    }
    stableCount = size === lastSize && size > 0 ? stableCount + 1 : 0;
    lastSize = size;
  }
  return true;
}

async function sendFrame (filePath, frameId) {
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.png'
    ? 'image/png'
    : ext === '.bmp'
      ? 'image/bmp'
      : ext === '.tif' || ext === '.tiff'
        ? 'image/tiff'
        : 'image/jpeg';

  const params = new URLSearchParams(PARAMS);
  params.set('frameId', frameId);
  const res = await fetch(`${FRAMES_URL}?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: buffer
  });
  const body = await res.json().catch(async () => ({ raw: await res.text() }));
  console.log(`[ftp_bridge] ${path.basename(filePath)} -> HTTP ${res.status}`, JSON.stringify(body, null, 2));
}

async function handleNewFile (filePath) {
  if (seen.has(filePath)) return;
  seen.add(filePath);

  const stable = await waitUntilStable(filePath);
  if (!stable) {
    console.log(`[ftp_bridge] ${filePath} desapareció antes de estabilizarse, se ignora`);
    return;
  }
  // Mismo frameId para la foto y su medición — así quedan correlacionadas
  // como el mismo ciclo de captura aunque sean 2 eventos distintos.
  const frameId = `FRAME-${randomUUID()}`;
  try {
    await sendFrame(filePath, frameId);
    // Se mueve a _sent tras mandarla — así un reinicio (ej. Task Scheduler
    // reviviéndolo) no vuelve a mandar todo lo que ya se procesó antes.
    fs.renameSync(filePath, path.join(SENT_DIR, path.basename(filePath)));
  } catch (err) {
    console.error(`[ftp_bridge] error mandando ${filePath}:`, err.message);
    return; // si la foto no se pudo mandar, tampoco tiene caso mandar su medición
  }

  if (AUTOVISION_ENABLED) {
    // Best-effort: si falla la medición, la foto ya se mandó bien — no se
    // reintenta ni se bloquea el resto de la vigilancia por esto.
    try {
      await sendMeasurement(frameId);
    } catch (err) {
      console.error(`[ftp_bridge] error leyendo/mandando medición de ${frameId}:`, err.message);
    }
  }
}

console.log(`[ftp_bridge] vigilando ${WATCH_DIR}`);
console.log(`[ftp_bridge] mandando a ${FRAMES_URL}?${PARAMS}`);

fs.watch(WATCH_DIR, (eventType, filename) => {
  if (!filename) return;
  const ext = path.extname(filename).toLowerCase();
  if (!IMAGE_EXT.has(ext)) return;
  handleNewFile(path.join(WATCH_DIR, filename));
});

// Procesa también lo que ya esté en la carpeta al arrancar.
for (const filename of fs.readdirSync(WATCH_DIR)) {
  const ext = path.extname(filename).toLowerCase();
  if (IMAGE_EXT.has(ext)) handleNewFile(path.join(WATCH_DIR, filename));
}
