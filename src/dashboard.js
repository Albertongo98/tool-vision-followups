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
  const badge = s.lastError
    ? `<span class="badge danger">error</span>`
    : `<span class="badge ok">ok</span>`;
  const errorHtml = s.lastError
    ? `<p class="err">${escapeHtml(s.lastError.at)} — ${escapeHtml(s.lastError.message)}</p>`
    : '';
  return `
    <div class="card">
      <h3>${escapeHtml(toolId)} ${badge}</h3>
      <dl>
        <dt>Último poll</dt><dd>${escapeHtml(s.lastPollAt) || '—'}</dd>
        <dt>Último evento procesado</dt><dd>${escapeHtml(s.lastEventAt) || '—'}</dd>
        <dt>Eventos procesados</dt><dd>${s.eventsProcessed}</dd>
        <dt>Cursor (since_seq)</dt><dd>${s.sinceSeq ?? '—'}</dd>
      </dl>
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
      <h4>${escapeHtml(t.product_code)} &middot; ${escapeHtml(t.operation_id)} &middot; ${escapeHtml(t.station_id)} &middot; ${escapeHtml(t.line_id)} <span class="faint">v${t.version}</span></h4>
      <div class="fields">${fields}</div>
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
    ? (templates.length ? templates.map(templateFormHtml).join('') : '<p class="faint">No hay templates activos todavía.</p>')
    : '';

  // Mismos tokens de color que tools.orcalabs.mx (el orquestador central),
  // para que esta pantalla se sienta parte de la misma familia visual aunque
  // sea un HTML plano server-rendered, no la misma SPA.
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="10">
<title>tool-vision-followups &middot; Control</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230e1216'/%3E%3Ctext x='16' y='22' font-family='monospace' font-size='14' font-weight='bold' fill='%23d6a23e' text-anchor='middle'%3EVF%3C/text%3E%3C/svg%3E">
<style>
  :root{
    --color-bg:#0e1216; --color-surface:#161b21; --color-border:#262d35;
    --color-text:#e6e9ec; --color-muted:#9aa4ae; --color-faint:#6b7681;
    --color-brass:#d6a23e; --color-ok:#3fb36b; --color-warn:#e0a93b; --color-danger:#e5604d;
  }
  *{box-sizing:border-box}
  body{
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
    background:var(--color-bg); color:var(--color-text); margin:0; padding:2rem;
  }
  header{display:flex; align-items:center; gap:.6rem; margin-bottom:1.5rem}
  .mark{
    width:28px; height:28px; border-radius:7px; background:var(--color-bg);
    border:1px solid var(--color-brass); color:var(--color-brass);
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-weight:bold; font-size:.7rem;
    display:flex; align-items:center; justify-content:center;
  }
  h1{font-size:.85rem; color:var(--color-muted); font-weight:600; letter-spacing:.04em; text-transform:uppercase; margin:0}
  h2{font-size:.75rem; color:var(--color-faint); text-transform:uppercase; letter-spacing:.08em; margin:2rem 0 .8rem; font-weight:600}
  .card,.tpl{
    background:var(--color-surface); border:1px solid var(--color-border); border-radius:.375rem;
    padding:1rem 1.2rem; margin-bottom:.8rem;
  }
  .card h3,.tpl h4{margin:0 0 .7rem; font-size:.9rem; display:flex; align-items:center; gap:.5rem}
  .faint{color:var(--color-faint); font-weight:normal; font-size:.75rem}
  dl{display:grid; grid-template-columns:auto 1fr; gap:.3rem .8rem; margin:0}
  dt{color:var(--color-faint); font-size:.75rem; text-transform:uppercase; letter-spacing:.04em}
  dd{margin:0; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:.8rem; color:var(--color-text)}
  .badge{
    font-family:ui-monospace,monospace; font-size:.65rem; text-transform:uppercase; letter-spacing:.04em;
    padding:.1rem .5rem; border-radius:1rem; border:1px solid currentColor;
  }
  .badge.ok{color:var(--color-ok)} .badge.danger{color:var(--color-danger)}
  .err{color:var(--color-danger); font-size:.8rem; margin:.6rem 0 0; font-family:ui-monospace,monospace}
  .fields{display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:.7rem}
  .tpl label{display:block; font-size:.7rem; color:var(--color-muted); text-transform:uppercase; letter-spacing:.03em}
  .tpl input{
    display:block; width:100%; margin-top:.3rem; padding:.4rem; font-size:.85rem;
    background:var(--color-bg); border:1px solid var(--color-border); border-radius:.375rem; color:var(--color-text);
  }
  button{
    margin-top:1rem; padding:.5rem 1.1rem; border:1px solid var(--color-brass); border-radius:.375rem;
    background:var(--color-brass); color:var(--color-bg); font-weight:600; font-size:.8rem; cursor:pointer;
  }
  button:hover{opacity:.9}
</style></head><body>
<header><div class="mark">VF</div><h1>tool-vision-followups &middot; ${escapeHtml(process.env.CORE_BASE_URL || '')}</h1></header>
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
