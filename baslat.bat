@echo off
chcp 65001 >nul
title AtaHukuk Baslatiliyor...

if not exist "D:\AtaHukuk\.tmp" mkdir "D:\AtaHukuk\.tmp"
set "PATH=D:\Programs;D:\tesseract;%PATH%"
set "TEMP=D:\AtaHukuk\.tmp"
set "TMP=D:\AtaHukuk\.tmp"
set "NEXT_TELEMETRY_DISABLED=1"

echo ============================================
echo   AtaHukuk - Sifreli Hukuk Platformu (Faz 3)
echo ============================================
echo.

echo [1/2] Arka uc (FastAPI :8000) baslatiliyor...
start "AtaHukuk Backend" cmd /k "cd /d D:\AtaHukuk\backend && set PATH=D:\Programs;D:\tesseract;%PATH% && set TEMP=D:\AtaHukuk\.tmp && set TMP=D:\AtaHukuk\.tmp && D:\AtaHukuk\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"

timeout /t 2 /nobreak >nul

echo [2/2] Web arayuzu (Next.js :3000) baslatiliyor...
start "AtaHukuk Frontend" cmd /k "cd /d D:\AtaHukuk\frontend && set PATH=D:\Programs;%PATH% && set TEMP=D:\AtaHukuk\.tmp && set TMP=D:\AtaHukuk\.tmp && set NEXT_TELEMETRY_DISABLED=1 && D:\Programs\node.exe D:\AtaHukuk\frontend\node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3000"

timeout /t 4 /nobreak >nul
start "" "http://localhost:3000"
echo.
echo AtaHukuk acildi: http://localhost:3000
echo Kapatmak icin acilan "AtaHukuk Backend" ve "AtaHukuk Frontend" pencerelerini kapatin.
pause
