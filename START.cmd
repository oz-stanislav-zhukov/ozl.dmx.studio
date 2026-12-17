@echo off
cd /d "%~dp0"
"ozl.dmx.studio-v0.6.0.exe" %*
if errorlevel 1 pause
