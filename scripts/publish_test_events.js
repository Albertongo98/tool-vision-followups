// scripts/publish_test_events.js
// Eventos de prueba por tool, publicados al bus real de la plataforma (no
// al handler directo) para que aparezcan y se puedan seguir en el dashboard
// principal. automate_followups vía publishRootEvent (igual que frameIngest),
// incluyendo ERP_SALES_ORDER_UNFULFILLABLE simulado con el payload real
// confirmado (seq 904-909); inspect_product_quality vía /frames ya desplegado
// (igual que set_template.js).
import 'dotenv/config';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { publishRootEvent } from '../src/platformClient.js';

const FRAMES_URL = process.env.FRAMES_URL || 'https://inspect-product-quality-production.up.railway.app/frames';

async function publishFollowupEvents () {
  const events = [
    {
      event: { type: '8D_REPORT_ISSUED', category: 'quality', severity: 'high' },
      asset: { asset_id: 'LINE-1', asset_type: 'production_line' },
      data: { reportId: `8D-TEST-${randomUUID().slice(0, 8)}`, ownerEmail: 'test.engineer@company.com' }
    },
    {
      event: { type: 'PROJECT_AT_RISK', category: 'project', severity: 'high' },
      asset: { asset_id: 'PROJ-TEST', asset_type: 'project' },
      data: { projectId: `PROJ-TEST-${randomUUID().slice(0, 8)}`, status: 'at_risk' }
    },
    {
      // payload real (seq 904-909, Ensayo Integral Escenario 6) — ver erpAdapters.js
      event: { type: 'ERP_SALES_ORDER_UNFULFILLABLE', category: 'erp', severity: 'high' },
      asset: { asset_id: 'ERP-MICROSIP', asset_type: 'erp_system' },
      data: {
        skuId: 'SKU-TEST-01', nombre: 'Articulo de prueba', erpType: 'microsip',
        orderId: 9099, targetIds: ['P-TEST-01'], articuloId: 1, existencia: 0,
        targetType: 'order', warehouseId: 'ALM-01', unidadesComprometidas: 10
      }
    }
  ];

  for (const event of events) {
    const res = await publishRootEvent(event, 'publish_test_events', '1.0.0');
    console.log(`[automate_followups] ${event.event.type} -> seq=${res.seq}`);
  }
}

async function publishFrameEvents () {
  for (const file of ['template.jpg', '1785457704825.jpg']) {
    const res = await fetch(FRAMES_URL, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(file) });
    const body = await res.json();
    console.log(`[inspect_product_quality] ${file} -> HTTP ${res.status} correlationId=${body.correlationId}`);
  }
}

await publishFollowupEvents();
await publishFrameEvents();
console.log('\nListo. En unos segundos (ciclo de poll) deben verse en el dashboard.');
