@echo off
chcp 65001 >nul
title AtaHukuk Firebase Hosting Yayinla
set "TEMP=D:\AtaHukuk\.tmp"
set "TMP=D:\AtaHukuk\.tmp"
set "NEXT_TELEMETRY_DISABLED=1"
set "STATIC_EXPORT=1"
set "PATH=D:\Programs;%PATH%"

if "%~1"=="" (
    set /p BACKEND_URL="Canli Backend URL'ini girin (or. https://kullanici-atahukuk.hf.space): "
) else (
    set "BACKEND_URL=%~1"
)

set "NEXT_PUBLIC_API_URL=%BACKEND_URL%"
echo.
echo [1/2] Frontend derleniyor (API: %NEXT_PUBLIC_API_URL%)...
cd /d D:\AtaHukuk\frontend
call .\node_modules\.bin\next.cmd build
if errorlevel 1 (
    echo [HATA] Derleme basarisiz!
    pause
    exit /b 1
)

echo.
echo [2/2] https://atahukuk-app-df95c.web.app adresine yayinlaniyor...
cd /d D:\AtaHukuk
call D:\AtaHukuk\.tmp\fb-cli\node_modules\.bin\firebase.cmd deploy --only hosting --project atahukuk-app-df95c --non-interactive
echo.
echo Tamamlandi!
pause
