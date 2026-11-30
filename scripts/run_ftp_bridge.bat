@echo off
set PRODUCT_CODE=HEYCO-LIVE2
set OPERATION_ID=OP-1
set STATION_ID=AOI-1
set LINE_ID=LINE-1
cd /d "C:\Users\yo_al\Desktop\tool-vision-followups"
node scripts\ftp_bridge_kit\ftp_bridge.js "C:\FTPRoot\camera"
