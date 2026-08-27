// src/dashboard.js
// Pantalla de seguimiento (HTML) + edición de umbrales de visión, para que
// alguien no técnico (Carlos) le dé seguimiento a la tool sin entrar a logs
// ni a SQL. Mismo patrón que scripts/view.js: Node puro, sin framework ni
// dependencias nuevas. Protegido con HTTP Basic Auth vía DASHBOARD_PASSWORD
// (si no está configurada, queda abierto — ver advertencia en poll.js).
import pool from './db/index.js';

const THRESHOLD_FIELDS = [
  { key: 'similarityMin', label: 'Similitud mínima (0-1)', step: '0.01' },
  { key: 'maxDiffAreaRatio', label: 'Área diferente máxima (0-1)', step: '0.001' },
  { key: 'defectConfidenceMin', label: 'Confianza mínima de defecto (0-1)', step: '0.01' },
  { key: 'alignmentMaxShift', label: 'Tolerancia de corrimiento (px)', step: '1' },
  { key: 'alignmentMaxRotationDeg', label: 'Tolerancia de rotación (°)', step: '1' },
  { key: 'alignmentRotationStepDeg', label: 'Paso de búsqueda de ángulo (°)', step: '1' }
];

function escapeHtml (s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function isAuthorized (req) {
  const expected = process.env.DASHBOARD_PASSWORD;
  if (!expected) return true; // sin configurar: queda abierto (advertencia al arrancar, ver poll.js)
  const [, encoded] = (req.headers.authorization || '').split(' ');
  if (!encoded) return false;
  const [, password] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
  return password === expected;
}

function requireAuth (res) {
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dashboard"', 'Content-Type': 'text/plain' });
  res.end('Autenticación requerida');
}

function statusCardHtml (toolId, s) {
  const errorHtml = s.lastError
    ? `<p class="err">⚠ ${escapeHtml(s.lastError.at)} — ${escapeHtml(s.lastError.message)}</p>`
    : '<p class="ok">✓ sin errores</p>';
  return `
    <div class="card">
      <h3>${escapeHtml(toolId)}</h3>
      <p>Último poll: ${escapeHtml(s.lastPollAt) || '—'}</p>
      <p>Último evento procesado: ${escapeHtml(s.lastEventAt) || '—'}</p>
      <p>Eventos procesados: ${s.eventsProcessed}</p>
      <p>Cursor (since_seq): ${s.sinceSeq ?? '—'}</p>
      ${errorHtml}
    </div>`;
}

function templateFormHtml (t) {
  const th = t.thresholds || {};
  const fields = THRESHOLD_FIELDS.map(({ key, label, step }) => `
      <label>${escapeHtml(label)}
        <input type="number" step="${step}" name="${key}" value="${th[key] ?? ''}">
      </label>`).join('');
  return `
    <form method="POST" action="/templates/${t.id}/thresholds" class="tpl">
      <h4>${escapeHtml(t.product_code)} &middot; ${escapeHtml(t.operation_id)} &middot; ${escapeHtml(t.station_id)} &middot; ${escapeHtml(t.line_id)} (v${t.version})</h4>
      ${fields}
      <button type="submit">Guardar</button>
    </form>`;
}

async function renderPage (tools, state) {
  const hasVision = tools.some((t) => t.meta.id === 'inspect_product_quality');
  const templates = hasVision
    ? (await pool.query(
        `SELECT id, product_code, operation_id, station_id, line_id, version, thresholds
         FROM vision_templates WHERE status = 'active' ORDER BY product_code`
      )).rows
    : [];

  const cards = tools.map((t) => statusCardHtml(t.meta.id, state[t.meta.id])).join('');
  const templatesSection = hasVision
    ? (templates.length ? templates.map(templateFormHtml).join('') : '<p>No hay templates activos todavía.</p>')
    : '';

  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="10">
<title>tool-vision-followups</title>
<style>
  body{font-family:system-ui,sans-serif;margin:2rem;background:#f6f7f9;color:#1b1f24}
  h1{font-size:1.1rem;color:#555;font-weight:normal}
  h2{font-size:1rem;margin-top:2rem}
  .card,.tpl{background:#fff;border:1px solid #e0e0e6;border-radius:10px;padding:1rem 1.2rem;margin-bottom:.8rem}
  .card h3,.tpl h4{margin:0 0 .5rem}
  .card p{margin:.2rem 0;font-size:.85rem}
  .err{color:#b3261e} .ok{color:#146c2e}
  .tpl label{display:block;margin:.5rem 0;font-size:.8rem;color:#444}
  .tpl input{display:block;width:160px;margin-top:.2rem;padding:.3rem}
  button{margin-top:.7rem;padding:.4rem 1rem;border:0;border-radius:6px;background:#2563eb;color:#fff;cursor:pointer}
</style></head><body>
<h1>tool-vision-followups &middot; ${escapeHtml(process.env.CORE_BASE_URL || '')}</h1>
${cards}
${hasVision ? `<h2>Umbrales de inspección visual</h2>${templatesSection}` : ''}
</body></html>`;
}

async function updateThresholds (req, templateId) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  const patch = {};
  for (const { key } of THRESHOLD_FIELDS) {
    const v = body.get(key);
    if (v !== null && v !== '') patch[key] = Number(v);
  }
  // Merge (jsonb ||) en vez de reemplazar: un campo vacío en el form no borra
  // los demás umbrales ya guardados.
  await pool.query(
    'UPDATE vision_templates SET thresholds = thresholds || $1::jsonb WHERE id = $2',
    [JSON.stringify(patch), templateId]
  );
}

export async function handleDashboardRequest (req, res, { tools, state }) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (!isAuthorized(req)) return requireAuth(res);

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(await renderPage(tools, state));
  }

  const match = req.method === 'POST' && url.pathname.match(/^\/templates\/([^/]+)\/thresholds$/);
  if (match) {
    await updateThresholds(req, match[1]);
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
}
