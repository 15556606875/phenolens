@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js。请先安装 Node.js 20 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

echo 正在启动 PhenoLens 本地工作台...
echo 启动后会在浏览器打开 http://127.0.0.1:5180
echo 如浏览器没有自动打开，请手动访问上面的地址。按 Ctrl+C 可停止服务。
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:5180'"
node server.mjs

if errorlevel 1 (
  echo.
  echo 服务启动失败，请查看上面的提示。若 5180 端口被占用，可在命令行中执行：
  echo   set PORT=5181 ^&^& node server.mjs
  pause
)
