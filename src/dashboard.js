// src/dashboard.js
// Pantalla de seguimiento (HTML) + edición de umbrales de visión + cierre de
// seguimientos, para que alguien no técnico (Carlos) le dé seguimiento a la
// tool sin entrar a logs ni a SQL. Mismo patrón que scripts/view.js: Node
// puro, sin framework nuevo.
// La protección de sesión (Logto) vive un nivel arriba, en poll.js — este
// módulo asume que ya pasó esa barrera cuando lo llaman.
import path from 'path';
import pool from './db/index.js';
import { resolvePath, STORAGE_ROOT } from './services/storageRefService.js';
import { createTemplate, activateTemplate } from './services/visionTemplateService.js';
import { DEFAULT_THRESHOLDS } from './tools/inspect_product_quality.js';
import { closeFollowup, reopenFollowup, updateFollowup } from './services/followupService.js';

const THRESHOLD_FIELDS = [
  { key: 'similarityMin', label: 'Similitud mínima', step: '0.01', help: 'Qué tan parecida debe ser la foto al template para aceptarla (0 = nada parecida, 1 = idéntica).' },
  { key: 'maxDiffAreaRatio', label: 'Área diferente máxima', step: '0.001', help: 'Qué porcentaje de la foto puede verse distinto antes de marcarla como defecto (0.03 = hasta 3%).' },
  { key: 'defectConfidenceMin', label: 'Confianza mínima de defecto', step: '0.01', help: 'Qué tan segura debe estar la comparación antes de reportar un defecto.' },
  { key: 'alignmentMaxShift', label: 'Tolerancia de corrimiento (px)', step: '1', help: 'Cuánto se le permite a la pieza no estar perfectamente centrada, en píxeles.' },
  { key: 'alignmentMaxRotationDeg', label: 'Tolerancia de rotación (°)', step: '1', help: 'Cuántos grados se le permite a la pieza quedar chueca antes de comparar.' },
  { key: 'alignmentRotationStepDeg', label: 'Paso de búsqueda de ángulo (°)', step: '1', help: 'Qué tan fino busca el ángulo correcto — más chico es más preciso pero más lento.' }
];

function escapeHtml (s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// pg regresa TIMESTAMPTZ como Date — sin esto, escapeHtml llama a su
// .toString() por defecto ("Wed Sep 30 2026 03:50:06 GMT+0000 (Coordinated
// Universal Time)"), largo y no siempre exacto a simple vista.
function formatDate (d) {
  return d instanceof Date ? d.toISOString() : String(d ?? '—');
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
  // Se muestra el valor EFECTIVO (el override guardado, o si no hay, el
  // default de fábrica) — antes se veía en blanco y parecía "sin configurar".
  const th = { ...DEFAULT_THRESHOLDS, ...(t.thresholds || {}) };
  const fields = THRESHOLD_FIELDS.map(({ key, label, step, help }) => `
      <label>${escapeHtml(label)}
        <input type="number" step="${step}" name="${key}" value="${th[key] ?? ''}">
        <span class="help">${escapeHtml(help)}</span>
      </label>`).join('');
  return `
    <form method="POST" action="/templates/${t.id}/thresholds" class="tpl">
      <h4>${escapeHtml(t.product_code)} &middot; ${escapeHtml(t.operation_id)} &middot; ${escapeHtml(t.station_id)} &middot; ${escapeHtml(t.line_id)} <span class="faint">v${t.version}</span></h4>
      <img class="thumb" src="/image?ref=${encodeURIComponent(t.image_ref)}" alt="template">
      <div class="fields">${fields}</div>
      <button type="submit">Guardar</button>
    </form>`;
}

const RESULT_LABELS = {
  accepted: { label: 'aceptada', cls: 'ok' },
  rejected: { label: 'defecto', cls: 'danger' },
  template_missing: { label: 'sin template', cls: 'warn' }
};

function frameCardHtml (f) {
  const rl = RESULT_LABELS[f.result] || { label: f.result, cls: '' };
  const combo = [f.product_code, f.operation_id, f.station_id, f.line_id].filter(Boolean).join(' · ');
  const canPromote = f.image_ref && f.product_code && f.operation_id && f.station_id && f.line_id;
  const promoteForm = canPromote ? `
      <form method="POST" action="/promote-template">
        <input type="hidden" name="imageRef" value="${escapeHtml(f.image_ref)}">
        <input type="hidden" name="productCode" value="${escapeHtml(f.product_code)}">
        <input type="hidden" name="operationId" value="${escapeHtml(f.operation_id)}">
        <input type="hidden" name="stationId" value="${escapeHtml(f.station_id)}">
        <input type="hidden" name="lineId" value="${escapeHtml(f.line_id)}">
        <button type="submit" class="small">Usar como template</button>
      </form>` : '';
  return `
    <div class="tpl frame">
      ${f.image_ref ? `<img class="thumb" src="/image?ref=${encodeURIComponent(f.image_ref)}" alt="frame">` : ''}
      <div>
        <p><span class="badge ${rl.cls}">${escapeHtml(rl.label)}</span> <span class="faint">${escapeHtml(combo)}</span></p>
        <p class="faint">${escapeHtml(formatDate(f.created_at))}${f.similarity_score != null ? ` · similitud ${f.similarity_score}` : ''}</p>
        ${promoteForm}
      </div>
    </div>`;
}

const PRIORITY_CLASS = { critical: 'danger', high: 'danger', medium: 'warn', low: 'ok' };
const PRIORITY_OPTIONS = ['critical', 'high', 'medium', 'low'];

// yyyy-MM-ddThh:mm, lo que <input type="datetime-local"> necesita — f.due_date
// llega como Date (pg) o null.
function toDatetimeLocal (d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16);
}

function followupCardHtml (f) {
  const isOpen = f.status !== 'closed';
  const badgeCls = isOpen ? (PRIORITY_CLASS[f.priority] || 'warn') : 'ok';
  const closeForm = isOpen ? `
      <form method="POST" action="/followups/${f.id}/close">
        <button type="submit" class="small">Cerrar</button>
      </form>` : `
      <form method="POST" action="/followups/${f.id}/reopen">
        <button type="submit" class="small">Reabrir</button>
      </form>`;
  const priorityOptions = PRIORITY_OPTIONS.map((p) =>
    `<option value="${p}" ${p === f.priority ? 'selected' : ''}>${p}</option>`).join('');
  const editForm = `
      <form method="POST" action="/followups/${f.id}/update" class="edit-followup">
        <label>Título <input type="text" name="title" value="${escapeHtml(f.title)}"></label>
        <label>Dueño <input type="text" name="owner" value="${escapeHtml(f.owner || '')}"></label>
        <label>Vence <input type="datetime-local" name="dueDate" value="${toDatetimeLocal(f.due_date)}"></label>
        <label>Prioridad <select name="priority">${priorityOptions}</select></label>
        <button type="submit" class="small">Guardar cambios</button>
      </form>`;
  const rawEventJson = f.raw_event ? JSON.stringify(f.raw_event, null, 2) : null;
  const detailHtml = `
      <details class="event-detail">
        <summary>Detalle del evento${f.source_event_type ? ` · ${escapeHtml(f.source_event_type)}` : ''}</summary>
        <dl>
          <dt>Origen</dt><dd>${escapeHtml(f.origin_type)} &middot; ${escapeHtml(f.origin_id)}</dd>
          <dt>source_event_id</dt><dd>${escapeHtml(f.source_event_id)}</dd>
        </dl>
        ${rawEventJson ? `<pre class="raw-event">${escapeHtml(rawEventJson)}</pre>` : '<p class="faint">Este seguimiento se creó antes de que empezáramos a guardar el evento crudo.</p>'}
        ${editForm}
      </details>`;
  return `
    <div class="tpl followup">
      <p>
        <span class="badge ${badgeCls}">${escapeHtml(f.status)}</span>
        <strong>${escapeHtml(f.title)}</strong>
        <span class="faint">&middot; ${escapeHtml(f.followup_code)}</span>
      </p>
      <p class="faint">
        Dueño: ${escapeHtml(f.owner || '—')} &middot;
        Prioridad: ${escapeHtml(f.priority)} &middot;
        Vence: ${escapeHtml(formatDate(f.due_date))}
        ${f.escalation_owner ? ` &middot; Escala a: ${escapeHtml(f.escalation_owner)}` : ''}
      </p>
      ${closeForm}
      ${detailHtml}
    </div>`;
}

const CATALOG_URL = 'https://api-events.orcalabs.mx/';

function followupTabsHtml (statusFilter, counts) {
  const tab = (value, label) => `<a class="tab${statusFilter === value ? ' active' : ''}" href="/?followupStatus=${value}">${label} (${counts[value] ?? 0})</a>`;
  return `<div class="tabs">${tab('open', 'Abiertos')}${tab('closed', 'Cerrados')}${tab('all', 'Todos')}</div>`;
}

async function renderPage (tools, state, openMode, searchParams) {
  const hasVision = tools.some((t) => t.meta.id === 'inspect_product_quality');
  const hasFollowups = tools.some((t) => t.meta.id === 'automate_followups');
  const templates = hasVision
    ? (await pool.query(
        `SELECT id, product_code, operation_id, station_id, line_id, version, thresholds, image_ref
         FROM vision_templates WHERE status = 'active' ORDER BY product_code`
      )).rows
    : [];
  const frames = hasVision
    ? (await pool.query(
        `SELECT id, result, similarity_score, diff_area_ratio, image_ref, created_at,
                raw_result->>'productCode' AS product_code, raw_result->>'operationId' AS operation_id,
                raw_result->>'stationId' AS station_id, raw_result->>'lineId' AS line_id
         FROM vision_inspection_results ORDER BY created_at DESC LIMIT 12`
      )).rows
    : [];

  const statusFilter = ['open', 'closed', 'all'].includes(searchParams?.get('followupStatus'))
    ? searchParams.get('followupStatus')
    : 'open';
  let followups = [];
  let followupCounts = { open: 0, closed: 0, all: 0 };
  if (hasFollowups) {
    const followupWhere = statusFilter === 'open' ? `WHERE status != 'closed'` : statusFilter === 'closed' ? `WHERE status = 'closed'` : '';
    followups = (await pool.query(
      `SELECT id, followup_code, title, owner, due_date, status, priority, escalation_owner,
              source_event_type, source_event_id, origin_type, origin_id, raw_event
       FROM followup_tasks ${followupWhere} ORDER BY (status = 'open') DESC, due_date ASC LIMIT 20`
    )).rows;
    const { rows: countRows } = await pool.query(`SELECT status, COUNT(*)::int AS n FROM followup_tasks GROUP BY status`);
    for (const { status, n } of countRows) {
      followupCounts.all += n;
      followupCounts[status === 'closed' ? 'closed' : 'open'] += n;
    }
  }

  const cards = tools.map((t) => statusCardHtml(t.meta.id, state[t.meta.id])).join('');
  const templatesSection = hasVision
    ? (templates.length ? templates.map(templateFormHtml).join('') : '<p class="faint">No hay templates activos todavía.</p>')
    : '';
  const framesSection = hasVision
    ? (frames.length ? frames.map(frameCardHtml).join('') : '<p class="faint">Todavía no llega ninguna foto.</p>')
    : '';
  const followupsSection = hasFollowups
    ? (followups.length ? followups.map(followupCardHtml).join('') : '<p class="faint">No hay seguimientos con ese filtro.</p>')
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
  .fields{display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:.9rem}
  .tpl label{display:block; font-size:.7rem; color:var(--color-muted); text-transform:uppercase; letter-spacing:.03em}
  .tpl input{
    display:block; width:100%; margin-top:.3rem; padding:.4rem; font-size:.85rem;
    background:var(--color-bg); border:1px solid var(--color-border); border-radius:.375rem; color:var(--color-text);
  }
  .help{display:block; margin-top:.25rem; font-size:.68rem; text-transform:none; letter-spacing:0; color:var(--color-faint); font-weight:normal}
  .section-help{color:var(--color-muted); font-size:.8rem; margin:0 0 .8rem}
  .thumb{width:100%; max-height:160px; object-fit:contain; background:#000; border-radius:.375rem; margin-bottom:.7rem; display:block}
  .frame{display:flex; gap:1rem; align-items:flex-start}
  .frame .thumb{width:120px; max-height:90px; margin-bottom:0; flex-shrink:0}
  .frame p{margin:.15rem 0; font-size:.8rem}
  .followup p{margin:.15rem 0; font-size:.8rem}
  .badge.warn{color:var(--color-warn)}
  button{
    margin-top:1rem; padding:.5rem 1.1rem; border:1px solid var(--color-brass); border-radius:.375rem;
    background:var(--color-brass); color:var(--color-bg); font-weight:600; font-size:.8rem; cursor:pointer;
  }
  button.small{margin-top:.5rem; padding:.3rem .7rem; font-size:.72rem}
  button:hover{opacity:.9}
  .open-mode{background:var(--color-warn); color:var(--color-bg); font-size:.75rem; font-weight:600; text-align:center; padding:.4rem; border-radius:.375rem; margin-bottom:1rem}
  .nav-actions{margin-left:auto; display:flex; gap:.6rem}
  .navlink{
    font-size:.72rem; color:var(--color-muted); text-decoration:none; border:1px solid var(--color-border);
    border-radius:.375rem; padding:.35rem .7rem; white-space:nowrap;
  }
  .navlink:hover{color:var(--color-text); border-color:var(--color-muted)}
  .tabs{display:flex; gap:.5rem; margin-bottom:.8rem}
  .tab{
    font-size:.72rem; text-transform:uppercase; letter-spacing:.03em; color:var(--color-faint); text-decoration:none;
    border:1px solid var(--color-border); border-radius:1rem; padding:.3rem .8rem;
  }
  .tab.active{color:var(--color-brass); border-color:var(--color-brass)}
  button.danger{background:transparent; color:var(--color-danger); border-color:var(--color-danger)}
  .event-detail{margin-top:.6rem; font-size:.75rem}
  .event-detail summary{cursor:pointer; color:var(--color-muted); text-transform:uppercase; letter-spacing:.03em; font-size:.7rem}
  .event-detail dl{margin:.6rem 0}
  .raw-event{
    background:var(--color-bg); border:1px solid var(--color-border); border-radius:.375rem;
    padding:.7rem; max-height:260px; overflow:auto; font-size:.72rem; white-space:pre-wrap; word-break:break-word;
  }
  .edit-followup{display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:.6rem; margin-top:.6rem}
  .edit-followup label{display:block; font-size:.68rem; color:var(--color-muted); text-transform:uppercase; letter-spacing:.03em}
  .edit-followup input, .edit-followup select{
    display:block; width:100%; margin-top:.25rem; padding:.35rem; font-size:.8rem;
    background:var(--color-bg); border:1px solid var(--color-border); border-radius:.375rem; color:var(--color-text);
  }
</style></head><body>
${openMode ? '<div class="open-mode">Modo abierto — sin autenticación</div>' : ''}
<header>
  <div class="mark">VF</div><h1>tool-vision-followups &middot; ${escapeHtml((process.env.ISOTOOLS_API_URL || process.env.CORE_BASE_URL) || '')}</h1>
  <nav class="nav-actions">
    <a class="navlink" href="${CATALOG_URL}">&larr; Todas las tools</a>
    ${!openMode ? '<a class="navlink" href="/auth/logout">Cerrar sesión</a>' : ''}
  </nav>
</header>
${cards}
${hasVision ? `
<h2>Fotos recientes</h2>
<p class="section-help">Cada foto que llega de la cámara. Si una está bien y quieres que sea la nueva referencia, dale "Usar como template".</p>
<p class="section-help">
  Puente FTP para una máquina nueva (descarga los que necesites — <a class="navlink" href="/download/ftp-bridge-readme">instrucciones aquí</a>):
  &middot; <a class="navlink" href="/download/ftp-bridge">Script (solo fotos)</a>
  &middot; <a class="navlink" href="/download/ftp-bridge-bat">su .bat</a>
  &middot; <a class="navlink" href="/download/ftp-bridge-autovision">Script (fotos + mediciones)</a>
  &middot; <a class="navlink" href="/download/ftp-bridge-autovision-bat">su .bat</a>
</p>
${framesSection}
<h2>Templates activos (la "pieza buena" con la que se compara)</h2>
${templatesSection}` : ''}
${hasFollowups ? `
<h2>Seguimientos</h2>
<p class="section-help">Las tareas que esta tool creó (reporte 8D, proyecto en riesgo, pedido del ERP sin surtir). Ciérralas cuando ya se resolvieron.</p>
${followupTabsHtml(statusFilter, followupCounts)}
${followupsSection}
<form method="POST" action="/followups/cleanup" onsubmit="return confirm('Esto borra para siempre los seguimientos y corridas de hoy hacia atrás (se quedan solo los creados hoy). No se puede deshacer. ¿Continuar?')">
  <button type="submit" class="danger">Limpiar historial (mantener solo lo de hoy)</button>
</form>` : ''}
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

async function readFormBody (req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

// Paso deliberado: convierte una foto YA recibida (nunca "la primera que
// llegó") en el nuevo template activo — reutiliza el archivo que ya está en
// storage, no hace falta volver a subirlo.
async function promoteToTemplate (req) {
  const body = await readFormBody(req);
  const imageRef = body.get('imageRef');
  const combo = {
    productCode: body.get('productCode'),
    operationId: body.get('operationId'),
    stationId: body.get('stationId'),
    lineId: body.get('lineId')
  };
  const template = await createTemplate({ ...combo, imageRef });
  await activateTemplate(template.id);
}

export async function handleDashboardRequest (req, res, { tools, state, openMode }) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/') {
    // Si renderPage truena (ej. una query mala) no debe quedar a medias un
    // writeHead(200) ya mandado — si no, el catch de arriba intenta mandar
    // un 500 sobre headers ya enviados y tira el proceso completo.
    const html = await renderPage(tools, state, openMode, url.searchParams);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  // Todo lo que necesita quien instala el puente en una máquina nueva vive
  // en scripts/ftp_bridge_kit/ — una sola carpeta autocontenida.
  const DOWNLOADS = {
    '/download/ftp-bridge': { file: 'ftp_bridge.js', contentType: 'application/javascript; charset=utf-8' },
    '/download/ftp-bridge-autovision': { file: 'ftp_bridge_autovision.js', contentType: 'application/javascript; charset=utf-8' },
    '/download/ftp-bridge-bat': { file: 'run_ftp_bridge.example.bat', contentType: 'application/bat; charset=utf-8' },
    '/download/ftp-bridge-autovision-bat': { file: 'run_ftp_bridge_autovision.example.bat', contentType: 'application/bat; charset=utf-8' },
    '/download/ftp-bridge-readme': { file: 'README.md', contentType: 'text/markdown; charset=utf-8' }
  };
  if (req.method === 'GET' && DOWNLOADS[url.pathname]) {
    const fs = await import('fs');
    const { file, contentType } = DOWNLOADS[url.pathname];
    const filePath = path.join(process.cwd(), 'scripts', 'ftp_bridge_kit', file);
    res.writeHead(200, { 'Content-Type': contentType, 'Content-Disposition': `attachment; filename="${file}"` });
    return fs.createReadStream(filePath)
      .on('error', () => { if (!res.headersSent) res.writeHead(404); res.end('no encontrado'); })
      .pipe(res);
  }

  if (req.method === 'GET' && url.pathname === '/image') {
    const ref = url.searchParams.get('ref');
    let filePath;
    try {
      filePath = resolvePath(ref);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('ref inválido');
    }
    // ref viene de un query param — nunca debe poder salirse de STORAGE_ROOT.
    if (!filePath.startsWith(STORAGE_ROOT)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('ref inválido');
    }
    const ext = path.extname(filePath).toLowerCase();
    try {
      if (ext === '.tif' || ext === '.tiff' || ext === '.bmp') {
        // Los navegadores no muestran TIFF/BMP en <img> — se convierte a PNG
        // al vuelo (las fotos reales de la cámara llegan en .tif).
        const sharp = (await import('sharp')).default;
        const png = await sharp(filePath).png().toBuffer();
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(png);
      }
      const fs = await import('fs');
      const contentType = ext === '.png' ? 'image/png' : 'image/jpeg';
      res.writeHead(200, { 'Content-Type': contentType });
      return fs.createReadStream(filePath)
        .on('error', () => { if (!res.headersSent) res.writeHead(404); res.end('no encontrada'); })
        .pipe(res);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('no encontrada');
    }
  }

  const match = req.method === 'POST' && url.pathname.match(/^\/templates\/([^/]+)\/thresholds$/);
  if (match) {
    await updateThresholds(req, match[1]);
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  if (req.method === 'POST' && url.pathname === '/promote-template') {
    await promoteToTemplate(req);
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  const closeMatch = req.method === 'POST' && url.pathname.match(/^\/followups\/([^/]+)\/close$/);
  if (closeMatch) {
    await closeFollowup(closeMatch[1]);
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  const reopenMatch = req.method === 'POST' && url.pathname.match(/^\/followups\/([^/]+)\/reopen$/);
  if (reopenMatch) {
    await reopenFollowup(reopenMatch[1]);
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  const updateMatch = req.method === 'POST' && url.pathname.match(/^\/followups\/([^/]+)\/update$/);
  if (updateMatch) {
    const body = await readFormBody(req);
    const dueDateRaw = body.get('dueDate');
    await updateFollowup(updateMatch[1], {
      title: body.get('title'),
      owner: body.get('owner'),
      priority: body.get('priority'),
      dueDate: dueDateRaw ? new Date(dueDateRaw).toISOString() : undefined
    });
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  // Borra lo de días anteriores (followup_tasks + su ledger de idempotencia
  // en tool_runs) — se queda solo lo creado "hoy" (fecha del servidor de BD).
  // Irreversible: el confirm() del botón es la única barrera.
  if (req.method === 'POST' && url.pathname === '/followups/cleanup') {
    await pool.query(`DELETE FROM followup_tasks WHERE created_at::date < CURRENT_DATE`);
    await pool.query(`DELETE FROM tool_runs WHERE started_at::date < CURRENT_DATE`);
    res.writeHead(303, { Location: '/' });
    return res.end();
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
}
