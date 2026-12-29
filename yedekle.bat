@echo off
chcp 65001 >nul
title AtaHukuk Sifreli Yedekleme
set "BACKUP_ROOT=D:\AtaHukuk_Yedekler"
if not exist "%BACKUP_ROOT%" mkdir "%BACKUP_ROOT%"

for /f "tokens=1-3 delims=." %%a in ("%date%") do set "DT=%%c-%%b-%%a"
for /f "tokens=1-2 delims=:" %%a in ("%time%") do set "TM=%%a-%%b"
set "TM=%TM: =0%"
set "TARGET=%BACKUP_ROOT%\AtaHukuk_Yedek_%DT%_%TM%.zip"

echo AtaHukuk veritabani (data), sifreli dosya kasasi (vault) ve anahtar (.env) yedekleniyor...
powershell -NoProfile -Command "Compress-Archive -Path 'D:\AtaHukuk\data','D:\AtaHukuk\vault','D:\AtaHukuk\.env' -DestinationPath '%TARGET%' -Force"

if exist "%TARGET%" (
    echo.
    echo [BASARILI] Yedek olusturuldu:
    echo %TARGET%
    echo.
    echo NOT: Bu yedek dosyasini harici bir diske veya guvenli bulut klasorune kopyalamaniz onerilir.
) else (
    echo [HATA] Yedek olusturulamadi.
)
pause
