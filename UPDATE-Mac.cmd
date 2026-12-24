@echo off
rem Builds the last commit for a Mac and installs it there over SSH:
rem   UPDATE-Mac.cmd ssh-name [--restart]
if "%~1"=="" echo Usage: UPDATE-Mac.cmd ssh-name [--restart] ^& exit /b 1
node "%~dp0desktop\mac-cross.cjs" %*
