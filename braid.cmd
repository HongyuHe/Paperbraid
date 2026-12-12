@echo off
setlocal
if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" "%~dp0bin\braid.js" %*
) else (
  node "%~dp0bin\braid.js" %*
)
exit /b %errorlevel%
