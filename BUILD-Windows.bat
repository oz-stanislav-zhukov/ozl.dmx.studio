@echo off
setlocal
pushd "%~dp0desktop" || exit /b 1
call npm.cmd ci --include=dev --no-audit --no-fund
if errorlevel 1 goto :failed
node build.cjs windows %*
if errorlevel 1 goto :failed
echo.
echo Ready: desktop\release\windows-x64\ozl.dmx.studio-Windows-x64.exe
popd
exit /b 0
:failed
set "rc=%errorlevel%"
popd
exit /b %rc%
