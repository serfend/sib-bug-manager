@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 (
    echo [SibTrack] Node.js 22.13+ and npm are required.
    if not defined SIB_NO_PAUSE pause
    popd
    exit /b 1
)
node.exe "src\tools\shortcuts.mjs" %*
set "result=%errorlevel%"
popd
exit /b %result%
