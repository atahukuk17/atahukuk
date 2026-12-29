import io
import os
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# İzole test ortamı (gerçek D:\AtaHukuk\data ve vault temiz kalsın)
_tmp = Path(tempfile.mkdtemp(prefix="atahukuk_test_"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_tmp / 'test.db').as_posix()}"

sys.path.insert(0, str(Path(__file__).resolve().parent))

import app.config as cfg  # noqa: E402

cfg.VAULT_DIR = _tmp / "vault"
cfg.VAULT_DIR.mkdir(parents=True, exist_ok=True)

from fastapi.testclient import TestClient  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.routers import documents as docs_router  # noqa: E402
from app.security import decrypt_vault_bytes, encrypt_vault_bytes  # noqa: E402
from app.services.doc_parser import parse_document_bytes  # noqa: E402
from app.services.udf_service import build_udf, parse_udf  # noqa: E402

docs_router.VAULT_DIR = cfg.VAULT_DIR


def make_multipage_turkish_tif() -> bytes:
    font_path = r"C:\Windows\Fonts\arial.ttf"
    font = ImageFont.truetype(font_path, 32) if Path(font_path).exists() else ImageFont.load_default()

    pages_text = [
        "ISTANBUL AGIR CEZA MAHKEMESINE\nESAS NO: 2026/145 E.\nSAVUNMA VE TAHLIYE TALEBI",
        "SAYFA IKI: ZAMANASIMI VE MESRU MUDAFAA\nTCK Madde 25 uyarinca beraat talep ederiz.",
    ]
    imgs = []
    for txt in pages_text:
        img = Image.new("RGB", (1400, 420), color="white")
        draw = ImageDraw.Draw(img)
        draw.multiline_text((40, 60), txt, fill="black", font=font, spacing=16)
        imgs.append(img)

    buf = io.BytesIO()
    imgs[0].save(buf, format="TIFF", save_all=True, append_images=imgs[1:])
    return buf.getvalue()


def run_all_tests():
    # 1) AES-256-GCM Zarf Şifreleme Testi
    sample = "Gizli müvekkil belgesi — ŞĞÜÖÇİı".encode("utf-8")
    enc_blob, wrapped_dek = encrypt_vault_bytes(sample)
    assert enc_blob != sample
    assert decrypt_vault_bytes(enc_blob, wrapped_dek) == sample
    print("[PASS] AES-256-GCM Zarf Sifreleme")

    # 2) .UDF Üretme + Offset Doğrulama + Geri Okuma Testi
    sample_petition = (
        "İSTANBUL 3. AĞIR CEZA MAHKEMESİ SAYIN BAŞKANLIĞINA\n\n"
        "SANIK: Ahmet Öztürk\n"
        "KONU: Zamanaşımı ve beraat talepli savunma dilekçesidir.\n\n"
        "AÇIKLAMALAR:\n"
        "Müvekkil hakkında TCK m. 86 kapsamında ileri sürülen iddialar mesnetsizdir.\n"
    )
    udf_bytes = build_udf("Savunma Dilekçesi", sample_petition)
    with zipfile.ZipFile(io.BytesIO(udf_bytes), "r") as zf:
        assert "content.xml" in zf.namelist()
        xml_root = ET.fromstring(zf.read("content.xml"))
        cdata_text = xml_root.find("content").text
        total_covered = 0
        for p in xml_root.find("elements").findall("paragraph"):
            for c in p.findall("content"):
                start = int(c.attrib["startOffset"])
                length = int(c.attrib["length"])
                assert start == total_covered, f"Offset uyusmazligi: {start} != {total_covered}"
                total_covered += length
        assert total_covered == len(cdata_text), f"Toplam uzunluk uyusmazligi: {total_covered} != {len(cdata_text)}"

    parsed_text, _ = parse_udf(udf_bytes)
    assert "Zamanaşımı" in parsed_text and "TCK m. 86" in parsed_text
    print("[PASS] UYAP .UDF Uretme, XML Offset Dogrulama ve Geri Okuma")

    # 3) Çok Sayfalı .TIF Türkçe OCR Testi
    tif_bytes = make_multipage_turkish_tif()
    parsed_tif = parse_document_bytes("taranmis_evrak.tif", tif_bytes)
    assert parsed_tif.page_count == 2, f"Beklenen 2 sayfa, gelen {parsed_tif.page_count}"
    assert parsed_tif.ocr_used is True
    assert "MAHKEMES" in parsed_tif.full_text.upper()
    assert "ZAMANASIMI" in parsed_tif.full_text.upper() or "MUDAFAA" in parsed_tif.full_text.upper()
    print(f"[PASS] Cok Sayfali .TIF Turkce OCR ({parsed_tif.page_count} sayfa okundu)")

    # 4) Uçtan Uca FastAPI Testi
    init_db()
    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/auth/setup-status").json()["needs_setup"] is True

        # İlk yönetici kurulumu
        r = client.post(
            "/api/auth/setup",
            json={
                "username": "yonetici",
                "full_name": "Av. Ata Yönetici",
                "email": "admin@atahukuk.com",
                "password": "GucluParola123!",
            },
        )
        assert r.status_code == 200, r.text

        # Katip rolünün kesinlikle reddedildiğini doğrula
        r_katip = client.post(
            "/api/admin/invitations",
            json={"email": "x@atahukuk.com", "full_name": "Test", "role": "katip"},
        )
        assert r_katip.status_code == 400
        print("[PASS] Katip rolu kesin olarak engellendi (yalnizca Yonetici/Avukat/Stajyer)")

        # Geçerli davetiye üret
        r_inv = client.post(
            "/api/admin/invitations",
            json={"email": "avukat@atahukuk.com", "full_name": "Av. Zeynep", "role": "lawyer"},
        )
        assert r_inv.status_code == 200

        # .UDF ve .TIF yükle
        r_up = client.post(
            "/api/documents/upload",
            data={"library_type": "petition", "tags": "ceza, beraat"},
            files=[
                ("files", ("savunma_2026.udf", udf_bytes, "application/zip")),
                ("files", ("taranmis_evrak.tif", tif_bytes, "image/tiff")),
            ],
        )
        assert r_up.status_code == 200, r_up.text
        up_json = r_up.json()
        assert len(up_json["uploaded"]) == 2
        udf_doc_id = up_json["uploaded"][0]["id"]

        # Kanun kaynağı yükle (Madde bazlı bölümleme testi)
        tck_sample = (
            "5237 SAYILI TÜRK CEZA KANUNU\n\n"
            "Madde 86 - (1) Kasten başkasının vücuduna acı veren kişi cezalandırılır.\n\n"
            "Madde 87 - (1) Kasten yaralama fiili neticesi sebebiyle ağırlaşmış ise ceza artırılır.\n"
        ).encode("utf-8")
        r_src = client.post(
            "/api/documents/upload",
            data={"library_type": "source", "source_category": "mevzuat", "title": "Türk Ceza Kanunu (TCK)"},
            files=[("files", ("tck.txt", tck_sample, "text/plain"))],
        )
        assert r_src.status_code == 200
        src_id = r_src.json()["uploaded"][0]["id"]
        src_detail = client.get(f"/api/documents/{src_id}").json()["document"]
        assert len(src_detail["chunks"]) == 2
        assert "Madde 86" in src_detail["chunks"][0]["article_ref"]
        print("[PASS] Kaynak Kutuphanesi Madde Bazli Kanun Bolumleme")

        # Arama modları: title / content / both + Türkçe karakter duyarsız
        r_title = client.get("/api/documents", params={"q": "savunma", "mode": "title", "library_type": "petition"})
        assert r_title.json()["total"] == 1
        r_content = client.get("/api/documents", params={"q": "zamanasimi", "mode": "content", "library_type": "petition"})
        assert r_content.json()["total"] >= 1
        r_both = client.get("/api/documents", params={"q": "kasten yaralama", "mode": "both", "library_type": "source"})
        assert r_both.json()["total"] == 1
        print("[PASS] Baslik / Icerik / Her Ikisi Turkce Hibrit Arama")

        # .UDF Export ve Orijinal İndirme Testi
        r_exp = client.get(f"/api/documents/{udf_doc_id}/export-udf")
        assert r_exp.status_code == 200 and len(r_exp.content) > 100
        r_orig = client.get(f"/api/documents/{udf_doc_id}/download")
        assert r_orig.status_code == 200 and r_orig.content == udf_bytes
        print("[PASS] Sifreli Kasadan Indirme & UYAP .UDF Disa Aktarma")

        # Audit Log Testi
        r_audit = client.get("/api/admin/audit-logs")
        assert r_audit.status_code == 200 and r_audit.json()["total"] >= 4
        print(f"[PASS] Denetim Izi (Audit Log): {r_audit.json()['total']} kayit dogrulandi")

    print("\nTUM FAZ 1 TESTLERI BASARIYLA GECTI!")


if __name__ == "__main__":
    run_all_tests()
