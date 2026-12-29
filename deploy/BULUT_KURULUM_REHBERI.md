# AtaHukuk — Buluta / Türkiye Sunucusuna (VPS) Taşıma Rehberi

Bu paket, yerelde (`D:\AtaHukuk`) test ettiğiniz AtaHukuk sistemini 5 kişilik ekibinizin ofisten ve adliyeden güvenli **HTTPS (TLS 1.3)** ile erişebileceği bir sunucuya taşımanız için hazırlanmıştır.

## 1. Sunucu Önerisi (KVKK & Yurt İçi Barındırma)
* **Konum:** İstanbul / Ankara veri merkezi (Türkiye lokasyonlu VPS)
* **Minimum Özellik:** 2 vCPU, 4 GB RAM, 60 GB SSD, Ubuntu 24.04 LTS
* **Alan Adı:** Ör. `kasa.atahukuk.com` (DNS A kaydını sunucu IP adresine yönlendirin)

## 2. Sunucuda Tek Seferlik Kurulum
```bash
# Docker kurulumu
curl -fsSL https://get.docker.com | sh

# AtaHukuk klasörünü sunucuya aktarın (ör. /opt/atahukuk)
cd /opt/atahukuk
```

## 3. Ortam Değişkenlerini (`.env`) Hazırlama
`D:\AtaHukuk\.env` dosyanızı sunucuya aktarın ve sonuna şu 2 satırı ekleyin:
```env
ATAHUKUK_DOMAIN=kasa.atahukuk.com
POSTGRES_PASSWORD=CokGucluBirVeritabaniParolasi2026!
```
> **ÖNEMLİ:** `ATAHUKUK_MASTER_KEY` değerini mutlaka koruyun; `vault/` klasöründeki AES-256-GCM şifreli belgeler bu anahtarla çözülür.

## 4. Sistemi Otomatik HTTPS ile Ayağa Kaldırma
```bash
docker compose -f deploy/docker-compose.prod.yml --env-file .env up -d --build
```
Caddy, alan adınız için **Let's Encrypt TLS 1.3 SSL sertifikasını** otomatik alır ve yeniler. 1–2 dakika içinde `https://kasa.atahukuk.com` üzerinden güvenli giriş yapabilirsiniz.

## 5. Yerel Yedekleme
Bilgisayarınızda çalışırken düzenli yedek almak için `D:\AtaHukuk\yedekle.bat` dosyasına çift tıklamanız yeterlidir. Yedekler tarih saat damgasıyla `D:\AtaHukuk_Yedekler\` klasörüne şifreli kasa + veritabanı + anahtar dosyası olarak kaydedilir.
