@echo off
REM Plantilla de configuración — copia este archivo, rellena tus valores
REM reales abajo, y guárdalo como tu propio .bat (ej. run_ftp_bridge.bat).
REM Ver README_ftp_bridge.md para que significa cada variable.

REM --- Obligatorias para mandar fotos ---
set PRODUCT_CODE=CAMBIAR-PRODUCT-CODE
set OPERATION_ID=CAMBIAR-OPERATION-ID
set STATION_ID=CAMBIAR-STATION-ID
set LINE_ID=CAMBIAR-LINE-ID

REM --- Opcionales: solo si vas a mandar mediciones de AutoVISION ---
REM Borra el "REM" de cada línea de abajo y pon los valores reales para activarlo.
REM set AUTOVISION_ENABLED=true
REM set AUTOVISION_HOST=CAMBIAR-IP-DEL-CONTROLADOR
REM set AUTOVISION_PORT=49211
REM set AUTOVISION_SITE_ID=CAMBIAR-SITE-ID
REM set AUTOVISION_CONTROLLER_ID=CAMBIAR-CONTROLLER-ID
REM set AUTOVISION_CHARACTERISTIC_ID=CAMBIAR-CHARACTERISTIC-ID
REM set AUTOVISION_INSTRUMENT_ID=CAMBIAR-INSTRUMENT-ID
REM set AUTOVISION_LOT_ID=CAMBIAR-LOT-ID
REM set AUTOVISION_JOB_ID=CAMBIAR-JOB-ID
REM set AUTOVISION_JOB_VERSION=1
REM set AUTOVISION_CALIBRATION_ID=CAMBIAR-CALIBRATION-ID
REM set AUTOVISION_CALIBRATION_VERSION=1
REM set AUTOVISION_SUCCESS_CODE=0
REM set AUTOVISION_RESULT_CODES={"0":"OK"}
REM set AUTOVISION_OUTPUT_MODE=measurement_line
REM set AUTOVISION_MEASUREMENT_UNIT=mm

REM --- Rutas: ajusta a donde tengas el repo y la carpeta de FTP ---
cd /d "CAMBIAR-RUTA-AL-REPO\tool-vision-followups"
node scripts\ftp_bridge.js "CAMBIAR-RUTA-A-LA-CARPETA-DE-FTP"
