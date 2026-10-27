// scripts/test_erp_adapter.js
// Self-check del adaptador ERP_SALES_ORDER_UNFULFILLABLE — sin red, sin
// Postgres. El payload de ejemplo es un calco de uno real (seq 904, Ensayo
// Integral IsoTools, Escenario 6), no inventado.
import assert from 'assert';
import { mapErpSalesOrderUnfulfillable } from '../src/services/erpAdapters.js';

// 1) Payload real (confirmado contra la plataforma)
{
  const real = {
    skuId: 'SKU-0001', nombre: 'Articulo demo 001', erpType: 'microsip',
    orderId: 9001, targetIds: ['P-009001'], articuloId: 1, existencia: 0,
    targetType: 'order', warehouseId: 'ALM-01', unidadesComprometidas: 35
  };
  const mapped = mapErpSalesOrderUnfulfillable(real);
  assert.strictEqual(mapped.orderId, 'P-009001', 'orderId debe preferir el folio legible (targetIds[0])');
  assert.strictEqual(mapped.contact, null, 'el payload real no trae contacto — no hay que inventarlo');
  assert.ok(mapped.reason.includes('SKU-0001') && mapped.reason.includes('35'), 'el motivo debe mencionar el artículo y las unidades faltantes');
  assert.strictEqual(mapped.raw, real, 'el crudo se conserva siempre');
  console.log('✓ payload real: orderId, motivo y crudo correctos');
}

// 2) Si algún día sí llega un orderId/folio con otro nombre de campo (sin targetIds)
{
  const mapped = mapErpSalesOrderUnfulfillable({ folio: 'F-123', existencia: 0 });
  assert.strictEqual(mapped.orderId, 'F-123');
  console.log('✓ cae en el nombre alterno (folio) si no hay targetIds');
}

// 3) Payload vacío — nunca debe tronar, todo sale null salvo el crudo
{
  const mapped = mapErpSalesOrderUnfulfillable({});
  assert.strictEqual(mapped.orderId, null);
  assert.strictEqual(mapped.contact, null);
  assert.strictEqual(mapped.reason, null);
  console.log('✓ payload vacío no truena, todo null');
}

console.log('\nTodos los checks del adaptador ERP pasaron.');
