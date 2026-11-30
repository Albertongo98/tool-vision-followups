export class MeasurementConnectorError extends Error {
  constructor(message, options = {}) {
    super(message, options.cause === undefined
      ? undefined
      : { cause: options.cause });
    this.name = 'MeasurementConnectorError';
    this.code = options.code ?? 'MEASUREMENT_CONNECTOR_ERROR';
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? null;
  }
}

export class MeasurementConnector {
  async connect() {
    throw new MeasurementConnectorError(
      'El conector debe implementar connect()',
      { code: 'CONNECT_NOT_IMPLEMENTED' }
    );
  }

  async readMeasurement() {
    throw new MeasurementConnectorError(
      'El conector debe implementar readMeasurement()',
      { code: 'READ_MEASUREMENT_NOT_IMPLEMENTED' }
    );
  }

  async disconnect() {
    throw new MeasurementConnectorError(
      'El conector debe implementar disconnect()',
      { code: 'DISCONNECT_NOT_IMPLEMENTED' }
    );
  }
}

export default MeasurementConnector;
