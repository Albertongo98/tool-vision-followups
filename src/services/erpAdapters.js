// src/services/erpAdapters.js
// Capa adaptadora (frontera anti-corrupción) entre lo que manda el conector
// de cada ERP y la forma interna que usa el resto del código. Si Microsip
// cambia cómo nombra un campo, esto es lo ÚNICO que hay que tocar — el
// runbook ya advirtió que los montos llegan como texto ("152340.50"), así
// que no hay que confiar en la forma del payload tal cual llega.
//
// TODO: los nombres de campo de abajo son el mejor intento con lo que
// sabemos hoy (ej. "folio" ya lo vimos en DOCTOS_VE de Microsip) — hay que
// confirmarlos contra un pedido real "no surtido" en el ERP y ajustar aquí.

function firstDefined (...values) {
  return values.find((v) => v !== undefined && v !== null && v !== '') ?? null;
}

export function mapErpSalesOrderUnfulfillable (raw = {}) {
  return {
    orderId: firstDefined(raw.orderId, raw.folio, raw.order_id, raw.docto_ve_id),
    contact: firstDefined(raw.contactEmail, raw.customerEmail, raw.contact, raw.clienteEmail),
    reason: firstDefined(raw.reason, raw.motivo, raw.unfulfillableReason),
    raw // se guarda siempre, aunque los tres de arriba fallen — nunca se pierde el dato original
  };
}
