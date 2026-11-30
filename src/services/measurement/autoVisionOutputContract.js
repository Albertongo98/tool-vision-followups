import { MeasurementConnectorError } from './measurementConnector.js';

export const AUTO_VISION_OUTPUT_VERSION = 'AV1';
export const AUTO_VISION_OUTPUT_DELIMITER = '|';
export const AUTO_VISION_OUTPUT_TERMINATOR = '\r\n';

const CYCLE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

export function normalizeAutoVisionMode(mode = 'AV1') {
  if (!['AV1', 'measurement_line'].includes(mode)) {
    throw new TypeError('outputMode debe ser AV1 o measurement_line');
  }
  return mode;
}

export function parseAutoVisionMeasurement(line, options = {}) {
  if (typeof line !== 'string' ||
      Buffer.byteLength(line, 'utf8') > (options.maxLineBytes ?? 512)) {
    throw invalidRecord('La medición autoVISION no es una línea válida');
  }
  const text = line.replace(/\r?\n$/, '');
  if (text === '<error>') {
    return { visionOk: false, value: null };
  }
  if (!/^[+-]?[0-9]+(?:\.[0-9]+)?$/.test(text) || !Number.isFinite(Number(text))) {
    throw invalidRecord('Se esperaba un número decimal o <error>');
  }
  return { visionOk: true, value: Number(text) };
}

function invalidRecord(message, details = null) {
  return new MeasurementConnectorError(message, {
    code: 'AUTOVISION_INVALID_RECORD',
    retryable: false,
    details
  });
}

export function parseAutoVisionOutput(line, options = {}) {
  if (typeof line !== 'string') {
    throw invalidRecord('La salida de autoVISION debe ser texto');
  }
  const maxLineBytes = options.maxLineBytes ?? 512;
  if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
    throw invalidRecord('La salida de autoVISION excede el límite configurado');
  }

  const fields = line.replace(/\r?\n$/, '').split(AUTO_VISION_OUTPUT_DELIMITER);
  if (fields.length !== 5 || fields[0] !== AUTO_VISION_OUTPUT_VERSION) {
    throw invalidRecord(
      'La salida de autoVISION no cumple AV1|ciclo|ok|código|valor',
      { field_count: fields.length, version: fields[0] ?? null }
    );
  }

  const [, cycleId, okText, resultCodeText, valueText] = fields;
  if (!CYCLE_ID_PATTERN.test(cycleId)) {
    throw invalidRecord('cycle_id de autoVISION no es válido');
  }
  if (okText !== '0' && okText !== '1') {
    throw invalidRecord('vision_ok de autoVISION debe ser 0 o 1');
  }
  if (!/^(0|[1-9][0-9]{0,4})$/.test(resultCodeText)) {
    throw invalidRecord('result_code de autoVISION debe ser un uint16');
  }
  const resultCode = Number(resultCodeText);
  if (resultCode > 65535) {
    throw invalidRecord('result_code de autoVISION excede uint16');
  }

  const visionOk = okText === '1';
  const successCode = options.successCode ?? 0;
  if (visionOk !== (resultCode === successCode)) {
    throw invalidRecord(
      'vision_ok contradice el código de resultado de autoVISION',
      { vision_ok: visionOk, result_code: resultCode, success_code: successCode }
    );
  }

  if (!visionOk && valueText !== '') {
    throw invalidRecord(
      'Una inspección fallida debe dejar vacío el valor de medición'
    );
  }
  const value = visionOk ? Number(valueText) : null;
  if (visionOk && (valueText.trim() === '' || !Number.isFinite(value))) {
    throw invalidRecord('Una inspección exitosa debe incluir un número finito');
  }

  return Object.freeze({
    cycleId,
    visionOk,
    resultCode,
    value
  });
}

export function encodeAutoVisionOutput(record) {
  const line = [
    AUTO_VISION_OUTPUT_VERSION,
    record.cycleId,
    record.visionOk ? '1' : '0',
    String(record.resultCode),
    record.value === null || record.value === undefined
      ? ''
      : String(record.value)
  ].join(AUTO_VISION_OUTPUT_DELIMITER);
  parseAutoVisionOutput(line, {
    successCode: record.successCode ?? 0,
    maxLineBytes: record.maxLineBytes ?? 512
  });
  return `${line}${AUTO_VISION_OUTPUT_TERMINATOR}`;
}
