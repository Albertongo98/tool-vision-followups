# Puente FTP → IsoTools (`ftp_bridge.js`)

Antes de correr este script en una máquina nueva, hay que configurarlo —
no funciona "tal cual" fuera de la máquina donde se escribió.

## Qué hace

- Vigila una carpeta local donde cae cada foto (FTP/FileZilla, o guardado
  local de AutoVISION).
- Manda cada foto nueva a `inspect_product_quality` en Railway, que la
  registra en la plataforma real como evento `FRAME_CAPTURED`.
- **Opcional:** si se configura, también se conecta por TCP directo al
  controlador de la cámara AutoVISION, pide la medición de esa misma pieza,
  y la manda para que la plataforma la agrupe en lotes (`MEASUREMENT_BATCH`)
  para la tool de mediciones de calidad.

## Primero: ¿qué necesitas, solo fotos o también mediciones?

**Solo fotos:** te basta el archivo `ftp_bridge.js` solo (hay un botón de
descarga en el dashboard de `inspect_product_quality`). No usa ninguna
librería externa para esto — solo Node.js.

**Fotos + mediciones de AutoVISION:** necesitas el **repositorio completo**,
no el archivo suelto. El script importa código compartido de
`src/services/measurement/` que no viaja solo con el archivo descargado.
Pide acceso al repo `tool-vision-followups` o que te pasen la carpeta
completa.

## Instalación

1. Instala [Node.js](https://nodejs.org) (18 o más reciente).
2. Si tienes el repo completo: abre una terminal ahí y corre `npm install`
   una sola vez.

## Configuración obligatoria (para mandar fotos)

El script no trae `.env` propio — las variables se definen antes de
correrlo. La forma más fácil en Windows: copia
[`run_ftp_bridge.example.bat`](run_ftp_bridge.example.bat), ponle tus
valores, guárdalo como tu propio `.bat`, y doble-clic para correrlo (o
prográmalo en el Programador de Tareas).

| Variable | Qué es | Ejemplo |
|---|---|---|
| `PRODUCT_CODE` | Código del producto que se inspecciona | `HEYCO-LIVE2` |
| `OPERATION_ID` | Identificador de la operación/estación de proceso | `OP-1` |
| `STATION_ID` | Identificador de la estación física (cámara/puesto) | `AOI-1` |
| `LINE_ID` | Identificador de la línea de producción | `LINE-1` |
| `FRAMES_URL` | A dónde mandar las fotos (normalmente no se cambia) | `https://inspect-product-quality-production.up.railway.app/frames` |

Al correrlo, el único argumento es la carpeta a vigilar:

```
node scripts\ftp_bridge.js "C:\ruta\a\tu\carpeta\de\FTP"
```

## Configuración opcional (solo si también vas a mandar mediciones)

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
