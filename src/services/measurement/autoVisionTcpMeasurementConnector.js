import net from 'node:net';
import { randomUUID } from 'node:crypto';
import {
  MeasurementConnector,
  MeasurementConnectorError
} from './measurementConnector.js';
import {
  AUTO_VISION_OUTPUT_TERMINATOR,
  normalizeAutoVisionMode,
  parseAutoVisionMeasurement,
  parseAutoVisionOutput
} from './autoVisionOutputContract.js';

function requiredString(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${name} debe ser un string no vacío`);
  }
  return value.trim();
}

function integerInRange(value, fallback, name, minimum, maximum) {
  const candidate = value ?? fallback;
  if (!Number.isInteger(candidate) || candidate < minimum || candidate > maximum) {
    throw new TypeError(`${name} debe ser un entero entre ${minimum} y ${maximum}`);
  }
  return candidate;
}

function normalizeIdentifiers(identifiers) {
  if (identifiers === null || typeof identifiers !== 'object') {
    throw new TypeError('identifiers debe ser un objeto');
  }
  return Object.freeze(Object.fromEntries([
    'partId',
    'lotId',
    'characteristicId',
    'instrumentId'
  ].map((field) => [field, requiredString(identifiers[field], `identifiers.${field}`)])));
}

function normalizeVision(vision) {
  if (vision === null || typeof vision !== 'object') {
    throw new TypeError('vision debe ser un objeto');
  }
  const successCode = integerInRange(
    vision.successCode,
    0,
    'vision.successCode',
    0,
    65535
  );
  if (vision.resultCodes === null || typeof vision.resultCodes !== 'object') {
    throw new TypeError('vision.resultCodes debe ser un objeto');
  }
  const resultCodes = {};
  for (const [code, label] of Object.entries(vision.resultCodes)) {
    integerInRange(Number(code), undefined, `vision.resultCodes.${code}`, 0, 65535);
    resultCodes[code] = requiredString(label, `vision.resultCodes.${code}`);
  }
  if (!Object.hasOwn(resultCodes, String(successCode))) {
    throw new TypeError('vision.successCode debe existir en vision.resultCodes');
  }
  return Object.freeze({
    jobId: requiredString(vision.jobId, 'vision.jobId'),
    jobVersion: integerInRange(vision.jobVersion, undefined, 'vision.jobVersion', 1, 65535),
    calibrationId: requiredString(vision.calibrationId, 'vision.calibrationId'),
    calibrationVersion: integerInRange(
      vision.calibrationVersion,
      undefined,
      'vision.calibrationVersion',
      1,
      65535
    ),
    successCode,
    resultCodes: Object.freeze(resultCodes)
  });
}

function abortError() {
  const error = new MeasurementConnectorError(
    'La operación autoVISION fue cancelada',
    { code: 'ABORT_ERR', retryable: false }
  );
  error.name = 'AbortError';
  return error;
}

function connectorError(error, code, message, retryable = true) {
  if (error instanceof MeasurementConnectorError) {
    return error;
  }
  return new MeasurementConnectorError(message, {
    code,
    cause: error,
    retryable
  });
}

export function createNodeTcpClient(configuration) {
  let socket = null;
  let buffer = '';
  const lines = [];
  let pending = null;
  let closedError = null;

  function settlePending(error, line) {
    if (pending === null) {
      return;
    }
    const current = pending;
    pending = null;
    clearTimeout(current.timer);
    current.signal?.removeEventListener('abort', current.onAbort);
    if (error === null) {
      current.resolve(line);
    } else {
      current.reject(error);
    }
  }

  function consumeBuffer(chunk) {
    buffer += chunk;
    const firstNewline = buffer.indexOf('\n');
    if (Buffer.byteLength(firstNewline < 0 ? buffer : buffer.slice(0, firstNewline), 'utf8') > configuration.connection.maxLineBytes) {
      const error = new MeasurementConnectorError(
        'La respuesta TCP de autoVISION excede el límite configurado',
        { code: 'AUTOVISION_LINE_TOO_LONG', retryable: false }
      );
      settlePending(error);
      socket?.destroy(error);
      return;
    }
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (Buffer.byteLength(line, 'utf8') > configuration.connection.maxLineBytes || lines.length >= 32) {
        const error = new MeasurementConnectorError('Respuesta TCP excesiva', {
          code: 'AUTOVISION_LINE_TOO_LONG', retryable: false
        });
        settlePending(error);
        socket?.destroy(error);
        return;
      }
      if (line.length > 0) {
        if (pending === null) {
          lines.push(line);
        } else {
          settlePending(null, line);
        }
      }
      newline = buffer.indexOf('\n');
    }
    if (Buffer.byteLength(buffer, 'utf8') > configuration.connection.maxLineBytes) {
      const error = new MeasurementConnectorError('Respuesta TCP excesiva', {
        code: 'AUTOVISION_LINE_TOO_LONG', retryable: false
      });
      settlePending(error);
      socket?.destroy(error);
    }
  }

  return {
    async connect({ signal } = {}) {
      if (signal?.aborted) {
        throw abortError();
      }
      await new Promise((resolve, reject) => {
        const candidate = net.createConnection({
          host: configuration.host,
          port: configuration.port
        });
        socket = candidate;
        candidate.setEncoding('utf8');
        candidate.setNoDelay(true);
        const onAbort = () => candidate.destroy(abortError());
        const connectTimer = setTimeout(() => candidate.destroy(
          new MeasurementConnectorError('Timeout de conexión autoVISION', {
            code: 'AUTOVISION_CONNECTION_TIMEOUT', retryable: true
          })
        ), configuration.connection.timeoutMs);
        const cleanup = () => {
          clearTimeout(connectTimer);
          signal?.removeEventListener('abort', onAbort);
          candidate.removeListener('connect', onConnect);
          candidate.removeListener('error', onInitialError);
        };
        const onConnect = () => {
          cleanup();
          candidate.on('data', consumeBuffer);
          candidate.on('error', (error) => {
            closedError = error;
            settlePending(error);
          });
          candidate.on('close', () => {
            closedError ??= new Error('La cámara cerró la conexión TCP');
            settlePending(closedError);
          });
          resolve();
        };
        const onInitialError = (error) => {
          cleanup();
          reject(error);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        candidate.once('connect', onConnect);
        candidate.once('error', onInitialError);
      });
    },

    async write(value, { signal } = {}) {
      if (signal?.aborted) {
        throw abortError();
      }
      if (socket === null || socket.destroyed) {
        throw closedError ?? new Error('El socket autoVISION no está conectado');
      }
      await new Promise((resolve, reject) => {
        socket.write(value, 'utf8', (error) => (
          error === undefined || error === null
            ? resolve()
            : reject(error)
        ));
      });
    },

    async readLine({ signal, timeoutMs } = {}) {
      if (signal?.aborted) {
        throw abortError();
      }
      if (lines.length > 0) {
        return lines.shift();
      }
      if (closedError !== null) {
        throw closedError;
      }
      if (pending !== null) {
        throw new Error('Ya existe una lectura TCP pendiente');
      }
      return new Promise((resolve, reject) => {
        const onAbort = () => settlePending(abortError());
        const timer = setTimeout(() => settlePending(
          new MeasurementConnectorError(
            'La cámara autoVISION no respondió dentro del tiempo configurado',
            { code: 'AUTOVISION_RESPONSE_TIMEOUT', retryable: true }
          )
        ), timeoutMs);
        pending = { resolve, reject, timer, signal, onAbort };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },

    async disconnect() {
      const current = socket;
      socket = null;
      settlePending(new Error('La conexión autoVISION fue cerrada'));
      if (current === null || current.destroyed) {
        return;
      }
      await new Promise((resolve) => {
        current.once('close', resolve);
        current.destroy();
      });
    }
  };
}

export class AutoVisionTcpMeasurementConnector extends MeasurementConnector {
  constructor(options) {
    super();
    if (options === null || typeof options !== 'object') {
      throw new TypeError('Las opciones del conector autoVISION son obligatorias');
    }
    const outputMode = normalizeAutoVisionMode(options.outputMode);
    this.configuration = Object.freeze({
      outputMode,
      measurementUnit: requiredString(options.measurementUnit ?? 'mm', 'measurementUnit'),
      host: requiredString(options.host, 'host'),
      port: integerInRange(options.port, 49211, 'port', 1, 65535),
      siteId: requiredString(options.siteId, 'siteId'),
      controllerId: requiredString(options.controllerId, 'controllerId'),
      identifiers: normalizeIdentifiers(options.identifiers),
      vision: normalizeVision(options.vision),
      triggerCommand: requiredString(
        options.triggerCommand ?? (outputMode === 'measurement_line' ? 'T' : 'TRIGGER'),
        'triggerCommand'
      ),
      connection: Object.freeze({
        timeoutMs: integerInRange(
          options.connection?.timeoutMs,
          5000,
          'connection.timeoutMs',
          1,
          60000
        ),
        maxLineBytes: integerInRange(
          options.connection?.maxLineBytes,
          512,
          'connection.maxLineBytes',
          64,
          4096
        )
      })
    });
    this.clientFactory = options.clientFactory ?? createNodeTcpClient;
    if (typeof this.clientFactory !== 'function') {
      throw new TypeError('clientFactory debe ser una función');
    }
    this.clock = options.clock ?? (() => new Date());
    if (typeof this.clock !== 'function') {
      throw new TypeError('clock debe ser una función');
    }
    this.client = null;
    this.state = 'disconnected';
    this.reading = false;
  }

  get connected() {
    return this.state === 'connected';
  }

  async connect({ signal } = {}) {
    if (signal?.aborted) {
      throw abortError();
    }
    if (this.connected) {
      return { status: 'connected' };
    }
    if (this.state !== 'disconnected') {
      throw new MeasurementConnectorError(
        `No se puede conectar desde el estado ${this.state}`,
        { code: 'INVALID_CONNECTOR_STATE' }
      );
    }
    this.state = 'connecting';
    let client;
    try {
      client = await this.clientFactory(this.configuration);
      await client.connect({ signal });
      this.client = client;
      this.state = 'connected';
      return { status: 'connected' };
    } catch (error) {
      await client?.disconnect?.().catch(() => {});
      this.client = null;
      this.state = 'disconnected';
      throw connectorError(
        error,
        'AUTOVISION_CONNECTION_FAILED',
        'No fue posible conectar con la cámara autoVISION'
      );
    }
  }

  async readMeasurement({ signal } = {}) {
    if (!this.connected || this.client === null) {
      throw new MeasurementConnectorError(
        'El conector autoVISION no está conectado',
        { code: 'CONNECTOR_NOT_CONNECTED' }
      );
    }
    if (this.reading) {
      throw new MeasurementConnectorError(
        'El conector autoVISION sólo admite un trigger pendiente',
        { code: 'AUTOVISION_CONCURRENT_TRIGGER', retryable: false }
      );
    }
    this.reading = true;
    try {
      await this.client.write(
        this.configuration.triggerCommand + (
          this.configuration.outputMode === 'AV1' ? AUTO_VISION_OUTPUT_TERMINATOR : ''
        ),
        { signal }
      );
      const line = await this.client.readLine({
        signal,
        timeoutMs: this.configuration.connection.timeoutMs
      });
      const parseOptions = {
        successCode: this.configuration.vision.successCode,
        maxLineBytes: this.configuration.connection.maxLineBytes
      };
      const simpleMode = this.configuration.outputMode === 'measurement_line';
      const record = simpleMode
        ? { ...parseAutoVisionMeasurement(line, parseOptions), cycleId: `local-${randomUUID()}` }
        : parseAutoVisionOutput(line, parseOptions);
      const receivedAt = this.clock();
      if (!(receivedAt instanceof Date) || !Number.isFinite(receivedAt.getTime())) {
        throw new TypeError('clock debe devolver una fecha válida');
      }
      const vision = this.configuration.vision;
      return {
        source: {
          type: 'autovision_tcp',
          site_id: this.configuration.siteId,
          controller_id: this.configuration.controllerId
        },
        received_at: receivedAt.toISOString(),
        fields: {
          cycle_id: record.cycleId,
          part_id: this.configuration.identifiers.partId,
          lot_id: this.configuration.identifiers.lotId,
          characteristic_id: this.configuration.identifiers.characteristicId,
          instrument_id: this.configuration.identifiers.instrumentId,
          value: record.value,
          data_ready: true,
          vision: {
            status: record.visionOk ? 'ok' : 'failed',
            result_code: simpleMode
              ? (record.visionOk ? 'MEASUREMENT_OK' : 'MEASUREMENT_INVALID')
              : (vision.resultCodes[record.resultCode] ?? `AUTOVISION_CODE_${record.resultCode}`),
            result_code_value: simpleMode ? (record.visionOk ? 0 : 1) : record.resultCode,
            job_id: vision.jobId,
            job_version: vision.jobVersion,
            calibration_id: vision.calibrationId,
            calibration_version: vision.calibrationVersion,
            image_reference: null
          }
        },
        diagnostics: {
          camera: {
            status: 'Good',
            protocol: 'autovision_tcp',
            output_contract: this.configuration.outputMode,
            ...(simpleMode ? {
              cycle_id_source: 'local_uuid',
              result_code_source: 'adapter',
              job_calibration_source: 'profile',
              raw_response: line,
              measurement_unit: this.configuration.measurementUnit
            } : {})
          }
        }
      };
    } catch (error) {
      const normalized = connectorError(
        error,
        'AUTOVISION_READ_FAILED',
        'No fue posible obtener una inspección de autoVISION'
      );
      // An uncertain response must never be reused for a later trigger.
      await this.disconnect().catch(() => {});
      throw normalized;
    } finally {
      this.reading = false;
    }
  }

  async disconnect() {
    if (this.state === 'disconnected') {
      return { status: 'disconnected' };
    }
    const client = this.client;
    this.client = null;
    this.state = 'disconnecting';
    try {
      await client?.disconnect?.();
    } catch (error) {
      throw connectorError(
        error,
        'AUTOVISION_DISCONNECT_FAILED',
        'No fue posible cerrar la conexión autoVISION',
        false
      );
    } finally {
      this.state = 'disconnected';
    }
    return { status: 'disconnected' };
  }
}

export default AutoVisionTcpMeasurementConnector;
