@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul || (echo Требуется Node.js 22+. & pause & exit /b 1)
where py >nul 2>nul || (echo Требуется Python 3. & pause & exit /b 1)

echo [1/3] Установка библиотек Solana...
call npm install || (pause & exit /b 1)
call npm run build || (pause & exit /b 1)

echo [2/3] Подготовка окружения Python...
if not exist ".venv\Scripts\python.exe" py -m venv .venv
call ".venv\Scripts\python.exe" -m pip install -r requirements.txt || (pause & exit /b 1)

echo [3/3] Готово.
echo Теперь запустите start.bat.
pause
