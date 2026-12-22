@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not defined PORT set PORT=3320
if not exist node_modules (
  echo 首次运行，正在安装依赖...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo 依赖安装失败，请检查 Node.js 与网络后重试。
    pause
    exit /b 1
  )
)
echo 正在启动 月夜花园：星火对决...
start "" "http://localhost:%PORT%"
node server.js
pause
