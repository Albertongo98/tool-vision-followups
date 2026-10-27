// src/services/erpAdapters.js
// Capa adaptadora (frontera anti-corrupción) entre lo que manda el conector
// de cada ERP y la forma interna que usa el resto del código. Si Microsip
// cambia cómo nombra un campo, esto es lo ÚNICO que hay que tocar.
//
// Confirmado contra 6 ERP_SALES_ORDER_UNFULFILLABLE reales guardados en la
// plataforma (seq 904-909, Ensayo Integral, Escenario 6): el payload real es
//   { skuId, nombre, erpType, orderId, targetIds: ["P-00XXXX"], articuloId,
//     existencia, targetType, warehouseId, unidadesComprometidas }
// No trae "contact" ni "reason" como texto — no hay a quién notificar en el
// evento (se queda en el owner genérico de la plantilla), y el "motivo" se
// arma de existencia/unidadesComprometidas, no viene como string.
// targetIds[0] (ej. "P-009001") es el folio legible — orderId es el id
// interno numérico (9001), se guarda en rawResult por si hace falta.

function firstDefined (...values) {
  return values.find((v) => v !== undefined && v !== null && v !== '') ?? null;
}

export function mapErpSalesOrderUnfulfillable (raw = {}) {
  const sku = firstDefined(raw.skuId, raw.nombre, raw.articuloId);
  const reason = raw.existencia === 0
    ? `sin existencia${sku ? ` de ${sku}` : ''}${raw.unidadesComprometidas ? ` (faltan ${raw.unidadesComprometidas} unidades)` : ''}`
    : firstDefined(raw.reason, raw.motivo, raw.unfulfillableReason);

  return {
    orderId: firstDefined(raw.targetIds?.[0], raw.orderId, raw.folio, raw.order_id),
    contact: firstDefined(raw.contactEmail, raw.customerEmail, raw.contact, raw.clienteEmail),
    reason,
    raw // se guarda siempre — nunca se pierde el dato original, aunque los tres de arriba fallen
  };
}
