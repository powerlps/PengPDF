@echo off
rem Launch PengPDF. Pass PDF paths as arguments to open them.
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0." %*
