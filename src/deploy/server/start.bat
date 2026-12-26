@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "PATH=%SystemRoot%\System32;%PATH%"
for /f "tokens=2 delims=:" %%C in ('chcp') do set "oldPage=%%C"
chcp 65001 >nul
set "result=1"
set "entered="
set "runtime="
set "check=const [a,b]=process.versions.node.split('.').map(Number); if(a<22 || (a===22 && b<13) || !require('node:sqlite').DatabaseSync) process.exit(1)"
pushd "%~dp0" && set "entered=1"
if not defined entered (
    echo [SibTrack] 无法访问程序目录，请先解压到本机目录并检查访问权限。
) else if not exist "server.cjs" (
    echo [SibTrack] 缺少 server.cjs，请完整解压服务端 ZIP 后再运行。
) else (
    if exist "runtime\node.exe" (
        "runtime\node.exe" -e "%check%" >nul 2>&1
        if not errorlevel 1 set "runtime=runtime\node.exe"
    )
    if not defined runtime (
        echo [SibTrack] 未找到可用的内置运行时，正在检查本机 Node.js...
        for %%N in (node.exe) do if not "%%~$PATH:N"=="" (
            "%%~$PATH:N" -e "%check%" >nul 2>&1
            if not errorlevel 1 set "runtime=%%~$PATH:N"
        )
    )
    if not defined runtime echo [SibTrack] 请重新完整解压 Windows x64 服务端包，或安装支持 SQLite 的 Node.js 22.13+。
)
if defined runtime "%runtime%" --disable-warning=ExperimentalWarning server.cjs --start
if defined runtime set "result=%errorlevel%"
if defined entered popd
if not "%result%"=="0" if not defined SIB_NO_PAUSE pause
if defined oldPage chcp %oldPage% >nul
exit /b %result%
