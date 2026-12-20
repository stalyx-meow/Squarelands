@echo off
setlocal
pushd "%~dp0" || exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" 2>nul
if errorlevel 1 (
    echo Squarelands requires Node.js 24 or newer. Install it from https://nodejs.org/ and try again.
    goto failed
)
node server/index.js --open
if errorlevel 1 goto failed
popd
exit /b 0
:failed
popd
pause
exit /b 1
