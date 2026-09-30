// scripts/set_template.js
// Paso deliberado: registra y activa una foto como template de referencia.
// Nunca pasa solo (a diferencia de antes) — hay que correr esto a propósito.
//
// Uso: node scripts/set_template.js "C:\ruta\a\la\foto.tif" PRODUCTO OP ESTACION LINEA
import fs from 'fs';
import path from 'path';

const [filePath, productCode, operationId, stationId, lineId] = process.argv.slice(2);
if (!filePath || !productCode || !operationId || !stationId || !lineId) {
  console.error('Uso: node scripts/set_template.js "C:\\ruta\\foto.tif" PRODUCTO OP ESTACION LINEA');
  process.exit(1);
}

const FRAMES_URL = process.env.FRAMES_URL || 'https://inspect-product-quality-production.up.railway.app/frames';
const ext = path.extname(filePath).toLowerCase();
const contentType = ext === '.png' ? 'image/png' : ext === '.bmp' ? 'image/bmp' : (ext === '.tif' || ext === '.tiff') ? 'image/tiff' : 'image/jpeg';

const params = new URLSearchParams({ productCode, operationId, stationId, lineId, asTemplate: 'true' });

const res = await fetch(`${FRAMES_URL}?${params}`, {
  method: 'POST',
  headers: { 'Content-Type': contentType },
  body: fs.readFileSync(filePath)
});
console.log(`HTTP ${res.status}`, JSON.stringify(await res.json(), null, 2));
