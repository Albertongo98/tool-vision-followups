// scripts/test_autovision_connector.js
// Self-check del conector AutoVISION (sin cámara real, sin Postgres): levanta
// un servidor TCP falso que habla el protocolo measurement_line real
// (trigger -> línea con el número o "<error>") y valida que
// AutoVisionTcpMeasurementConnector lo lee correctamente de punta a punta.
//
// Uso: node scripts/test_autovision_connector.js
import 'dotenv/config';
import assert from 'assert';
import net from 'net';
import { AutoVisionTcpMeasurementConnector } from '../src/services/measurement/autoVisionTcpMeasurementConnector.js';
import { toRawMeasurementV2 } from '../src/services/measurementBatchService.js';

function startFakeAutoVision (responseLine) {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.on('data', () => socket.write(`${responseLine}\r\n`));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main () {
  // 1) Medición exitosa
  {
    const server = await startFakeAutoVision('79.378');
    const { port } = server.address();
    const connector = new AutoVisionTcpMeasurementConnector({
      outputMode: 'measurement_line',
      host: '127.0.0.1',
      port,
      siteId: 'PLANT-01',
      controllerId: 'MICROHAWK-01',
      identifiers: { partId: 'HEYCO-TEST', lotId: 'BATCH-FTP-TEST', characteristicId: 'HEIGHT-01', instrumentId: 'MICROHAWK-01' },
      vision: { jobId: 'JOB-1', jobVersion: 1, calibrationId: 'CAL-1', calibrationVersion: 1, successCode: 0, resultCodes: { 0: 'OK' } }
    });
    await connector.connect();
    const reading = await connector.readMeasurement();
    assert.strictEqual(reading.fields.value, 79.378, 'debe leer el valor decimal real');
    assert.strictEqual(reading.fields.vision.status, 'ok', 'debe marcar ok cuando no es <error>');
    assert.strictEqual(reading.source.controller_id, 'MICROHAWK-01');
    await connector.disconnect();
    server.close();
    console.log('✓ medición exitosa: value=79.378, status=ok');

    // Mapeo al contrato crudo v2 de collect_quality_measurements (CONTRACTS.md §1.1)
    const measurement = toRawMeasurementV2(reading);
    assert.strictEqual(measurement.schema_version, '2.0.0');
    assert.strictEqual(measurement.source_type, 'vision_camera');
    assert.strictEqual(measurement.source_protocol, 'autovision_tcp');
    assert.strictEqual(measurement.value, 79.378);
    assert.strictEqual(measurement.controller_id, 'MICROHAWK-01');
    assert.strictEqual(measurement.vision.status, 'ok');
    assert.strictEqual(measurement.acquisition.output_contract, 'measurement_line');
    assert.strictEqual(measurement.acquisition.raw_response, '79.378');
    console.log('✓ mapeo a contrato crudo v2: schema_version=2.0.0, acquisition.output_contract=measurement_line');
  }

  // 2) <error> del lado de la cámara (pieza mal leída, etc.)
  {
    const server = await startFakeAutoVision('<error>');
    const { port } = server.address();
    const connector = new AutoVisionTcpMeasurementConnector({
      outputMode: 'measurement_line',
      host: '127.0.0.1',
      port,
      siteId: 'PLANT-01',
      controllerId: 'MICROHAWK-01',
      identifiers: { partId: 'HEYCO-TEST', lotId: 'BATCH-FTP-TEST', characteristicId: 'HEIGHT-01', instrumentId: 'MICROHAWK-01' },
      vision: { jobId: 'JOB-1', jobVersion: 1, calibrationId: 'CAL-1', calibrationVersion: 1, successCode: 0, resultCodes: { 0: 'OK' } }
    });
    await connector.connect();
    const reading = await connector.readMeasurement();
    assert.strictEqual(reading.fields.value, null, '<error> no debe traer valor');
    assert.strictEqual(reading.fields.vision.status, 'failed');
    await connector.disconnect();
    server.close();
    console.log('✓ <error> de la cámara: value=null, status=failed');
  }

  console.log('\nTodos los checks del conector AutoVISION pasaron.');
}

main().catch((err) => {
  console.error('✗ self-check falló:', err);
  process.exit(1);
});
