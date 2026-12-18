@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "app=%~dp0desktop\release\windows-x64\ozl.dmx.studio-Windows-x64.exe"
if not exist "%app%" goto :missing
if /i "%~1"=="--check" goto :check
set "arg=%~1"
if not defined arg goto :launch
if /i "%arg:~0,17%"=="--studio-profile=" goto :launch
echo This launcher opens the native studio. Use START-Browser.cmd for legacy bridge arguments.
exit /b 2

:launch
start "" "%app%" %*
if errorlevel 1 exit /b 1
exit /b 0

:check
echo Found native studio: "%app%"
exit /b 0

:missing
echo Cannot find native studio: "%app%"
echo Run BUILD-Windows.bat in this folder, or explicitly run START-Browser.cmd for browser mode.
exit /b 1
