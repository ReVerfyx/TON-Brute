@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Сначала запустите setup.bat.
  pause
  exit /b 1
)
if not exist "dist\auto-bridge.js" (
  echo Модуль TON не найден. Запустите setup.bat заново.
  pause
  exit /b 1
)

echo.
echo  ========================================
echo   TONfinder — веб-интерфейс
echo  ========================================
echo  IP и порт берутся из настроек (settings.json).
echo  По умолчанию: http://0.0.0.0:23045
echo  Для остановки нажмите Ctrl+C
echo.

call ".venv\Scripts\python.exe" app.py
if errorlevel 1 pause
