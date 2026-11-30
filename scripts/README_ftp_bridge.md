# Puente FTP → IsoTools

Antes de correr cualquiera de estos scripts en una máquina nueva, hay que
configurarlo — no funcionan "tal cual" fuera de la máquina donde se
escribieron. Hay **dos scripts**, elige el que necesites:

| Script | Qué manda | Dependencias |
|---|---|---|
| [`ftp_bridge.js`](ftp_bridge.js) | Solo fotos | Ninguna — solo Node.js, se descarga y corre solo |
| [`ftp_bridge_autovision.js`](ftp_bridge_autovision.js) | Fotos + mediciones de AutoVISION por TCP | Ninguna — también se descarga y corre solo |

Los dos son autocontenidos: cualquiera se puede descargar como archivo
suelto (hay botones de descarga en el dashboard de `inspect_product_quality`)
y correr en una máquina nueva sin clonar el repo completo ni hacer
`npm install`.

## Qué hacen

- Ambos vigilan una carpeta local donde cae cada foto (FTP/FileZilla, o
  guardado local de AutoVISION) y mandan cada foto nueva a
  `inspect_product_quality` en Railway (evento `FRAME_CAPTURED` real).
- `ftp_bridge_autovision.js` además se conecta por TCP directo al
  controlador de la cámara AutoVISION, pide la medición de esa misma pieza,
  y la manda para que la plataforma la agrupe en lotes (`MEASUREMENT_BATCH`)
  para la tool de mediciones de calidad.

## Instalación

Solo instala [Node.js](https://nodejs.org) (18 o más reciente). Ninguno de
los dos scripts necesita `npm install` ni nada más.

## Configuración obligatoria (para mandar fotos, en ambos scripts)

Ninguno de los dos trae `.env` propio — las variables se definen antes de
correrlos. La forma más fácil en Windows: copia la plantilla que
corresponda ([`run_ftp_bridge.example.bat`](run_ftp_bridge.example.bat) o
[`run_ftp_bridge_autovision.example.bat`](run_ftp_bridge_autovision.example.bat)),
ponle tus valores, guárdala como tu propio `.bat`, y doble-clic para
correrla (o prográmala en el Programador de Tareas).

| Variable | Qué es | Ejemplo |
|---|---|---|
| `PRODUCT_CODE` | Código del producto que se inspecciona | `HEYCO-LIVE2` |
| `OPERATION_ID` | Identificador de la operación/estación de proceso | `OP-1` |
| `STATION_ID` | Identificador de la estación física (cámara/puesto) | `AOI-1` |
| `LINE_ID` | Identificador de la línea de producción | `LINE-1` |
| `FRAMES_URL` | A dónde mandar las fotos (normalmente no se cambia) | `https://inspect-product-quality-production.up.railway.app/frames` |

Al correrlo, el único argumento es la carpeta a vigilar:

```
node ftp_bridge.js "C:\ruta\a\tu\carpeta\de\FTP"
node ftp_bridge_autovision.js "C:\ruta\a\tu\carpeta\de\FTP"
```

## Configuración obligatoria extra (solo en `ftp_bridge_autovision.js`)

Pon `AUTOVISION_ENABLED=true` y llena **todas** estas — si falta una, el
script truena al arrancar con un mensaje que dice exactamente cuál falta:

| Variable | Qué es |
|---|---|
| `AUTOVISION_HOST` | IP o nombre de red del controlador de la cámara |
| `AUTOVISION_PORT` | Puerto TCP del controlador (default `49211`) |
| `AUTOVISION_SITE_ID` | Identificador de la planta/sitio |
| `AUTOVISION_CONTROLLER_ID` | Identificador del controlador/cámara específico |
| `AUTOVISION_CHARACTERISTIC_ID` | Qué característica mide (ej. `HEIGHT-01`) |
| `AUTOVISION_INSTRUMENT_ID` | Identificador del instrumento de medición |
| `AUTOVISION_LOT_ID` | Identificador del lote (opcional, default genérico) |
| `AUTOVISION_JOB_ID` / `AUTOVISION_JOB_VERSION` | ID y versión del "job" de visión configurado en la cámara |
| `AUTOVISION_CALIBRATION_ID` / `AUTOVISION_CALIBRATION_VERSION` | ID y versión de la calibración activa |
| `AUTOVISION_SUCCESS_CODE` | Código que la cámara devuelve cuando todo salió bien (default `0`) |
| `AUTOVISION_RESULT_CODES` | JSON con el significado de cada código, ej. `{"0":"OK","1":"LOW"}` |
| `AUTOVISION_OUTPUT_MODE` | `measurement_line` (recomendado, más simple) o `AV1` (protocolo completo) |
| `AUTOVISION_MEASUREMENT_UNIT` | Unidad de medida (default `mm`) |

Estos valores **no son inventables** — hay que confirmarlos con quien
configuró la cámara/controlador en planta (el "job" de visión, la
calibración activa, etc.).

## Cómo saber si está funcionando

Cada foto o medición mandada imprime una línea en la consola con el
resultado HTTP. Si algo falla, el mensaje de error dice qué.

## Nota para quien mantiene el repo (no para quien solo lo usa)

`ftp_bridge_autovision.js` es una copia autocontenida a propósito — repite
la lógica del protocolo TCP que también vive en
`src/services/measurement/` para poder descargarse sola, sin el repo
completo. Si el contrato con `collect_quality_measurements` cambia o el
protocolo de la cámara cambia, hay que actualizar **los dos lados**.
