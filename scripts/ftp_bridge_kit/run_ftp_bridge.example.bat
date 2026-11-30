@echo off
REM Plantilla de configuración — copia este archivo (ya debe estar en esta
REM misma carpeta, junto a ftp_bridge.js), rellena tus valores reales abajo,
REM y guárdalo como tu propio .bat (ej. run_ftp_bridge.bat). Ver README.md
REM en esta misma carpeta para qué significa cada variable.

REM --- Revisa si Node.js esta instalado; si no, lo instala con winget ---
where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
  echo Node.js no esta instalado. Intentando instalarlo con winget...
  where winget >nul 2>nul
  if %ERRORLEVEL% neq 0 (
    echo No se encontro winget. Instala Node.js manualmente desde https://nodejs.org y vuelve a correr este .bat.
    pause
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS.LTS --silent --accept-source-agreements --accept-package-agreements
  if %ERRORLEVEL% neq 0 (
    echo La instalacion automatica fallo. Instala Node.js manualmente desde https://nodejs.org y vuelve a correr este .bat.
    pause
    exit /b 1
  )
  echo Node.js instalado. Cierra esta ventana y vuelve a correr este .bat para que tome el cambio.
  pause
  exit /b 0
)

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

REM --- Lo unico que debes cambiar aqui abajo es la carpeta de FTP a vigilar ---
cd /d "%~dp0"
node ftp_bridge.js "CAMBIAR-RUTA-A-LA-CARPETA-DE-FTP"
