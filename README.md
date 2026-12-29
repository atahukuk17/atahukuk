# AtaHukuk — Şifreli Hukuk Arşivi, `.udf` / `.tif` OCR ve LangGraph Akıl Yürüten Asistan

AtaHukuk; hukuk büroları için **AES-256-GCM şifreli dilekçe kasası**, **UYAP `.udf` okuma/çıkarma**, **çok sayfalı `.tif` Türkçe OCR**, **Hukuki Kaynak Kütüphanesi (TCK/CMK/Doktrin)**, **LangGraph Akıl Yürüten Hukuk Asistanı (`/legal-agent`)**, **İçtihat Merkezi** ve **HMK/CMK/İYUK Kesin Süre Hesaplayıcı** sunan tam yığın (FastAPI + Next.js) web uygulamasıdır.

---

## Hızlı Yerel Çalıştırma (Windows)
1. `D:\AtaHukuk\baslat.bat` dosyasına çift tıklayın (arka uç `:8000` ve web arayüzü `:3000` açılır).
2. Tarayıcıdan `http://localhost:3000` adresine girin ve ilk yönetici hesabınızı oluşturun.
3. Düzenli yedek almak için `D:\AtaHukuk\yedekle.bat` dosyasını çalıştırın.

---

## Ücretsiz Webe Yayınlama Rehberi (Adım Adım)

> **GÜVENLİK KURALI:** `.env` dosyasını, `vault/` klasörünü ve `data/` veritabanını **asla GitHub'a göndermeyin** (`.gitignore` tarafından otomatik engellenir). Tüm gizli anahtarlar bulut platformlarının **Environment Variables / Secrets** ekranından girilir.

### 1. Adım — GitHub Deposuna Aktarma
```bash
cd D:\AtaHukuk
git status          # .env, vault/, data/, .venv/, node_modules/ GÖRÜNMEMELİ!
git add .
git commit -m "AtaHukuk: Faz 1-3 + LangGraph legal-agent + bulut deploy hazirligi"
git branch -M main
git remote add origin https://github.com/<KULLANICI_ADINIZ>/atahukuk.git
git push -u origin main
```

### 2. Adım — Kalıcı Dış Veritabanı & Vektör Deposu (Ücretsiz Katman)
Ücretsiz hostingde (Render / Hugging Face Spaces) yerel disk sıfırlanabildiği için kalıcı depolama bağlayın:
* **Veritabanı (Supabase — Ücretsiz PostgreSQL):**
  1. [supabase.com](https://supabase.com) üzerinden ücretsiz proje oluşturun.
  2. **Settings → Database → Connection string (URI)** adresini kopyalayın (`postgresql://postgres:SIFRE@db.xxxx.supabase.co:5432/postgres?sslmode=require`).
* **Kalıcı Vektör Deposu (Opsiyonel — Qdrant Cloud Ücretsiz 1 GB):**
  1. [cloud.qdrant.io](https://cloud.qdrant.io) üzerinden ücretsiz cluster açın.
  2. `QDRANT_URL` ve `QDRANT_API_KEY` değerlerini not alın. *(Girilmezse yerel BM25 hibrit araması otomatik fallback olarak çalışır.)*

### 3. Adım — Backend Yayını (Hugging Face Spaces veya Render — Ücretsiz)
Kök dizindeki `Dockerfile` doğrudan `python:3.11-slim`, Türkçe Tesseract OCR ve `PORT=7860` ile hazırdır.

* **Seçenek A — Hugging Face Spaces (Docker Space — Ücretsiz 16 GB RAM):**
  1. [huggingface.co/new-space](https://huggingface.co/new-space) → **Space SDK: Docker (Blank)** seçin ve GitHub deponuzu bağlayın.
  2. **Settings → Variables and secrets** ekranına şunları ekleyin:
     * `ATAHUKUK_MASTER_KEY` *(yerel `.env` dosyanızdaki değer)*
     * `ATAHUKUK_JWT_SECRET` *(yerel `.env` dosyanızdaki değer)*
     * `DATABASE_URL` *(Supabase PostgreSQL URI)*
     * `ALLOWED_ORIGINS` *(4. adımda oluşacak Vercel URL'iniz, ör. `https://atahukuk.vercel.app`)*
     * `COOKIE_SECURE=true`
     * *(Opsiyonel)* `QDRANT_URL`, `QDRANT_API_KEY`, `TAVILY_API_KEY` veya `SERPER_API_KEY`, `GEMINI_API_KEY` veya `OPENAI_API_KEY`
* **Seçenek B — Render.com (Web Service — Docker):**
  1. [dashboard.render.com](https://dashboard.render.com) → **New + → Web Service** → GitHub deponuzu seçin → **Runtime: Docker**.
  2. Aynı Environment Variables değerlerini girin (`PORT` Render tarafından otomatik atanır; `Dockerfile` `${PORT:-7860}` olarak uyumludur).

### 4. Adım — Frontend Yayını (Vercel veya Cloudflare Pages — Ücretsiz)
* **Vercel (Önerilen — Next.js için en kolay):**
  1. [vercel.com/new](https://vercel.com/new) → GitHub deponuzu seçin.
  2. **Root Directory** olarak `frontend` seçin.
  3. **Environment Variables** bölümüne ekleyin:
     * `NEXT_PUBLIC_API_URL` = 3. adımda aldığınız backend URL'i (ör. `https://kullanici-atahukuk.hf.space` veya `https://atahukuk-api.onrender.com`).
  4. **Deploy** butonuna basın.
* **Cloudflare Pages:** Aynı şekilde Root Directory `frontend`, Build command `npm run build`, `NEXT_PUBLIC_API_URL` ortam değişkeniyle yayınlayabilirsiniz.
* Son olarak 3. adımdaki backend `ALLOWED_ORIGINS` değerini kesinleşen frontend adresinizle güncelleyin.
