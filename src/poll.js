// src/poll.js
// Reemplaza al bus interno de IsoTools para nuestras 2 tools: cada
// POLL_INTERVAL_MS, trae eventos nuevos de la plataforma (por cursor),
// corre el mismo handler(event) que vivía dentro del repo, y publica el
// resultado de vuelta por HTTP. La lógica de negocio (inspect_product_quality,
// automate_followups y sus 6 servicios) es idéntica a la nativa — lo único
// que cambia es cómo entra y sale el evento.
import 'dotenv/config';
import http from 'http';
import pool from './db/index.js';
import { consume, publish } from './platformClient.js';
import * as inspectProductQuality from './tools/inspect_product_quality.js';
import * as automateFollowups from './tools/automate_followups.js';
import { handleDashboardRequest } from './dashboard.js';
import { handleFrameUpload } from './frameIngest.js';
import { handleMeasurementUpload } from './measurementIngest.js';
import { flushMeasurementBatch } from './services/measurementBatchService.js';
import { handleLogin, handleCallback, handleLogout, handleMe, ssoConfigured, getSession } from './auth/oidc.js';

const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 5000);
const MEASUREMENT_BATCH_WINDOW_MS = Number(process.env.MEASUREMENT_BATCH_WINDOW_MS || 15000);
const ALL_TOOLS = { inspect_product_quality: inspectProductQuality, automate_followups: automateFollowups };
// TOOL_IDS filtra qué tools corre este proceso (ej. "inspect_product_quality").
// Sin definir, corre las dos — así el default local (npm run start) no cambia;
// en Railway cada servicio (un servicio por tool) fija su propio TOOL_IDS.
const TOOLS = (process.env.TOOL_IDS ? process.env.TOOL_IDS.split(',') : Object.keys(ALL_TOOLS))
  .map((id) => ALL_TOOLS[id.trim()]);

// Estado en memoria para /status — de solo lectura, se pierde si el proceso
// se reinicia (no hace falta persistirlo, es un vistazo del momento, no auditoría).
const state = {};
for (const tool of TOOLS) {
  state[tool.meta.id] = { lastPollAt: null, lastEventAt: null, lastError: null, eventsProcessed: 0, sinceSeq: null };
}

// GET /events y /events/subscriptions/:id devuelven la fila "plana" de la
// tabla (module_id, asset_id, event_type...), no el sobre anidado que espera
// un handler nativo (module.id, asset.asset_id, event.type). El bus interno
// arma ese sobre antes de invocar al handler; aquí lo hacemos nosotros.
function toEnvelope (row) {
  return {
    event_id: row.event_id,
    timestamp: row.timestamp,
    platform_version: row.platform_version,
    module: { id: row.module_id, version: row.module_version },
    asset: {
      asset_id: row.asset_id,
      asset_type: row.asset_type,
      plant_id: row.plant_id,
      area_id: row.area_id,
      line_id: row.line_id,
      location: row.location
    },
    event: { type: row.event_type, category: row.category, severity: row.severity },
    data: row.data,
    metadata: row.metadata,
    correlation_id: row.correlation_id,
    causation_id: row.causation_id,
    seq: row.seq
  };
}

// AggregateError (ej. Postgres caído: ECONNREFUSED en varias direcciones a
// la vez) trae `.message` vacío — el detalle real vive en `.errors`.
function errorMessage (err) {
  return err.message || err.errors?.map((e) => e.message).join('; ') || String(err);
}

async function getCursor (toolId) {
  const inserted = await pool.query(
    'INSERT INTO poll_cursors (tool_id) VALUES ($1) ON CONFLICT (tool_id) DO NOTHING RETURNING since_seq',
    [toolId]
  );
  if (inserted.rows[0]) return inserted.rows[0].since_seq;
  const { rows } = await pool.query('SELECT since_seq FROM poll_cursors WHERE tool_id = $1', [toolId]);
  return rows[0].since_seq;
}

async function saveCursor (toolId, sinceSeq) {
  await pool.query(
    'UPDATE poll_cursors SET since_seq = $1, updated_at = NOW() WHERE tool_id = $2',
    [sinceSeq, toolId]
  );
}

async function tick (tool) {
  const toolId = tool.meta.id;
  const s = state[toolId];
  s.lastPollAt = new Date().toISOString();
  s.lastError = null; // se vuelve a poner solo si ESTA vuelta falla — si no, no se queda pegado un error viejo

  const cursor = await getCursor(toolId);
  const page = await consume(toolId, cursor);
  if (!page || page.events.length === 0) return;

  for (const row of page.events) {
    const event = toEnvelope(row);
    let results;
    try {
      results = await tool.handler(event);
    } catch (err) {
      // ponytail: el cursor avanza por lote (next_seq), no por evento — un evento
      // que falla aquí no se reintenta solo, queda logueado y se sigue con el resto.
      // Si esto se vuelve frecuente, mover a cursor-por-evento o dead-letter.
      console.error(`[${toolId}] error procesando ${event.event_id}:`, err.message);
      s.lastError = { at: new Date().toISOString(), message: errorMessage(err), eventId: event.event_id };
      continue;
    }
    s.eventsProcessed++;
    s.lastEventAt = new Date().toISOString();
    if (!results) continue;
    for (const result of Array.isArray(results) ? results : [results]) {
      try {
        const res = await publish(result, event, toolId, tool.meta.version);
        console.log(`[${toolId}] ${event.event.type} (seq ${event.seq}) -> ${result.event.type} · ${res.status} seq=${res.seq}`);
      } catch (err) {
        console.error(`[${toolId}] error publicando resultado de ${event.event_id}:`, err.message);
        s.lastError = { at: new Date().toISOString(), message: errorMessage(err), eventId: event.event_id };
      }
    }
  }

  if (page.next_seq != null) {
    await saveCursor(toolId, page.next_seq);
    s.sinceSeq = page.next_seq;
  }
}

// Espera creciente (runbook 11.2): si el core no responde, no insistir cada
// POLL_INTERVAL_MS fijo — duplica la espera por cada fallo seguido, con tope,
// y vuelve al intervalo normal en cuanto una vuelta sale bien.
let consecutiveFailures = 0;
const MAX_BACKOFF_MS = 60000;

async function loop () {
  let anyFailure = false;
  for (const tool of TOOLS) {
    await tick(tool).catch((err) => {
      anyFailure = true;
      console.error(`[poll] fallo en ${tool.meta.id}:`, err.message);
      state[tool.meta.id].lastError = { at: new Date().toISOString(), message: errorMessage(err) };
    });
  }
  consecutiveFailures = anyFailure ? consecutiveFailures + 1 : 0;
  const delay = anyFailure
    ? Math.min(POLL_INTERVAL_MS * (2 ** consecutiveFailures), MAX_BACKOFF_MS)
    : POLL_INTERVAL_MS;
  if (anyFailure) console.warn(`[poll] reintentando en ${delay}ms (fallo #${consecutiveFailures} seguido)`);
  setTimeout(loop, delay);
}

// Servidor HTTP: /health y /status (JSON, sin autenticar, no exponen nada
// sensible) + "/" (dashboard HTML sin autenticar, con umbrales editables —
// ver dashboard.js). Node puro, sin framework nuevo.

const PORT = process.env.PORT || 8080;
http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/health') {
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    return res.end(JSON.stringify({ status: 'ok' }));
  }
  if (url.pathname === '/ready') {
    // No depende de que lleguen eventos (ERP u otros) — solo de que el
    // proceso tenga lo que necesita para operar (su propia base).
    return pool.query('SELECT 1').then(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ready' }));
    }).catch((err) => {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'not_ready', error: errorMessage(err) }));
    });
  }
  if (url.pathname === '/status') {
    res.setHeader('Content-Type', 'application/json');
    res.writeHead(200);
    return res.end(JSON.stringify({
      pollIntervalMs: POLL_INTERVAL_MS,
      coreBaseUrl: (process.env.ISOTOOLS_API_URL || process.env.CORE_BASE_URL),
      toolIds: TOOLS.map((t) => t.meta.id),
      tools: state
    }, null, 2));
  }
  if (url.pathname === '/frames') {
    // Máquina a máquina (el puente local de la cámara) — el SSO es solo
    // para personas, igual que el poll al core nunca se protege con sesión.
    return handleFrameUpload(req, res, url).catch((err) => {
      console.error('[frameIngest] error:', errorMessage(err));
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: errorMessage(err) }));
    });
  }

  if (url.pathname === '/measurements') {
    // Mismo trato que /frames: máquina a máquina, sin sesión.
    return handleMeasurementUpload(req, res).catch((err) => {
      console.error('[measurementIngest] error:', errorMessage(err));
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: errorMessage(err) }));
    });
  }

  if (url.pathname === '/auth/login') {
    return handleLogin(req, res, url).catch((err) => {
      console.error('[auth] error en login:', errorMessage(err));
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('error iniciando el login');
    });
  }
  if (url.pathname === '/auth/callback') {
    return handleCallback(req, res).catch((err) => {
      console.error('[auth] error en callback:', errorMessage(err));
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('no se pudo completar el login — intenta de nuevo desde /auth/login');
    });
  }
  if (url.pathname === '/auth/logout') {
    return handleLogout(req, res).catch((err) => {
      console.error('[auth] error en logout:', errorMessage(err));
      res.writeHead(302, { Location: '/' });
      res.end();
    });
  }
  if (url.pathname === '/auth/me') {
    return handleMe(req, res);
  }

  // Modo abierto (runbook Sección 12.2): mientras no haya SSO configurado
  // (o para lo que no requiere persona, ver /frames arriba), se deja pasar
  // — dashboard.js pinta el aviso correspondiente.
  if (ssoConfigured() && !getSession(req)) {
    const returnTo = encodeURIComponent(url.pathname + url.search);
    res.writeHead(302, { Location: `/auth/login?returnTo=${returnTo}` });
    return res.end();
  }

  handleDashboardRequest(req, res, { tools: TOOLS, state, openMode: !ssoConfigured() }).catch((err) => {
    console.error('[dashboard] error:', errorMessage(err));
    // Red de seguridad: si algún handler ya mandó writeHead antes de tronar,
    // mandar otro acá tira el proceso completo (ERR_HTTP_HEADERS_SENT).
    if (res.headersSent) return;
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('error interno');
  });
}).listen(PORT, () => console.log(`[poll] status en :${PORT} (/health, /status, / dashboard)`));

console.log(`[poll] arrancando · intervalo ${POLL_INTERVAL_MS}ms · plataforma ${(process.env.ISOTOOLS_API_URL || process.env.CORE_BASE_URL)}`);
loop();

// Agrupa mediciones pendientes en MEASUREMENT_BATCH cada ventana — separado
// del loop() de arriba (ese consume eventos del bus, este publica mediciones
// que entraron por /measurements). No hace nada si no hay nada encolado.
setInterval(() => {
  flushMeasurementBatch().then((result) => {
    if (result) console.log(`[measurementBatch] ${result.batchId} · ${result.readings} lecturas · seq=${result.seq}`);
  }).catch((err) => console.error('[measurementBatch] error:', errorMessage(err)));
}, MEASUREMENT_BATCH_WINDOW_MS);
