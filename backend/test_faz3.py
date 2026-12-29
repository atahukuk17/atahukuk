import os
import sys
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="atahukuk_faz3_test_"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_tmp / 'test_faz3.db').as_posix()}"

sys.path.insert(0, str(Path(__file__).resolve().parent))

import app.config as cfg  # noqa: E402

cfg.VAULT_DIR = _tmp / "vault"
cfg.VAULT_DIR.mkdir(parents=True, exist_ok=True)

from fastapi.testclient import TestClient  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.routers import documents as docs_router  # noqa: E402
from app.services.deadline_service import calculate_legal_deadline  # noqa: E402
from app.services.precedent_service import extract_precedent_metadata  # noqa: E402

docs_router.VAULT_DIR = cfg.VAULT_DIR


def run_faz3_tests():
    # 1) Adli Tatil & Resmi Tatil Süre Hesaplama Testi
    # 2026-07-10 + 2 hafta = 2026-07-24 (Adli tatile rastlar!) -> HMK: 2026-09-07 (Pazartesi)
    hmk_adli = calculate_legal_deadline("2026-07-10", 2, "weeks", "HMK", adli_tatil_uzatir=True)
    assert hmk_adli["adli_tatil_applied"] is True
    assert hmk_adli["due_date"] == "2026-09-07", f"Beklenen 2026-09-07, gelen {hmk_adli['due_date']}"

    # CMK m. 331/4 -> 2026-09-03 (Perşembe)
    cmk_adli = calculate_legal_deadline("2026-07-10", 2, "weeks", "CMK", adli_tatil_uzatir=True)
    assert cmk_adli["adli_tatil_applied"] is True
    assert cmk_adli["due_date"] == "2026-09-03", f"Beklenen 2026-09-03, gelen {cmk_adli['due_date']}"

    # 2026-10-15 + 2 hafta = 2026-10-29 (Cumhuriyet Bayramı!) -> 2026-10-30'a kaymalı
    holiday_case = calculate_legal_deadline("2026-10-15", 2, "weeks", "HMK", adli_tatil_uzatir=True)
    assert holiday_case["holiday_shifted"] is True
    assert holiday_case["due_date"] == "2026-10-30", f"Beklenen 2026-10-30, gelen {holiday_case['due_date']}"
    print("[PASS] HMK/CMK Adli Tatil (7 Eylul / 3 Eylul) ve Resmi Tatil (29 Ekim) Hesabi")

    # 2) Yargıtay Karar Metninden Otomatik Daire / Esas / Karar / Tarih Ayrıştırma
    sample_yargitay = (
        "T.C. YARGITAY\n"
        "1. Ceza Dairesi\n"
        "Esas No: 2024/3142\n"
        "Karar No: 2025/891\n"
        "Karar Tarihi: 18.02.2025\n\n"
        "Sanığın kendisine yönelen haksız saldırıyı orantılı biçimde defettiği, TCK 25. madde uyarınca meşru müdafaa şartlarının oluştuğu anlaşılmakla beraatine karar verilmesi gerekir."
    )
    meta = extract_precedent_metadata(sample_yargitay)
    assert meta["court_type"] == "Yargıtay"
    assert "1. Ceza Dairesi" in meta["chamber"]
    assert meta["esas_no"] == "2024/3142"
    assert meta["karar_no"] == "2025/891"
    assert meta["karar_tarihi"] == "18.02.2025"
    print("[PASS] Yargitay Kararindan Otomatik Daire/Esas/Karar/Tarih Ayristirma")

    # 3) FastAPI Uçtan Uca Faz 3 Testi
    init_db()
    with TestClient(app) as client:
        assert client.post(
            "/api/auth/setup",
            json={
                "username": "yonetici",
                "full_name": "Av. Ata Yönetici",
                "email": "admin@atahukuk.com",
                "password": "GucluParola123!",
            },
        ).status_code == 200

        # Emsal Karar Kaydet
        r_p = client.post(
            "/api/precedents",
            json={"full_text": sample_yargitay, "client_side": "lehe", "tags": ["meşru müdafaa", "beraat"]},
        )
        assert r_p.status_code == 200, r_p.text
        assert r_p.json()["precedent"]["esas_no"] == "2024/3142"

        # İçtihat Araştırma + Portal Sorguları + Pro Köprü Analiz Paketi
        r_res = client.post(
            "/api/precedents/research",
            json={
                "case_summary": "Müvekkil sanık hakkında TCK 25 meşru müdafaa nedeniyle beraat talebi.",
                "law_branch": "Ceza Hukuku",
                "client_role": "Sanık / Şüpheli",
            },
        )
        assert r_res.status_code == 200, r_res.text
        res_data = r_res.json()
        assert len(res_data["portal_queries"]) >= 4
        assert len(res_data["matched_precedents"]) == 1
        assert "2024/3142" in res_data["analysis_prompt"]
        print("[PASS] Ictihat Arastirma, Portal Sorgulari ve Pro Kopru Uygunluk Analiz Paketi")

        # Atölye Pro Köprü Dual-RAG içinde Doğrulanmış Emsal Havuzu Entegrasyonu
        r_br = client.post(
            "/api/bridge/compile-prompt",
            json={
                "instruction": "TCK 25 meşru müdafaa beraat savunması yaz",
                "include_petitions": True,
                "source_categories": ["ictihat"],
            },
        )
        assert r_br.status_code == 200
        assert "2024/3142" in r_br.json()["compiled_prompt"]
        print("[PASS] Atolye Dual-RAG <-> Dogrulanmis Emsal Havuzu Entegrasyonu")

        # Kesin Süre Kaydet & Listele & Metinden Süre Yakala
        r_dl = client.post(
            "/api/deadlines",
            json={
                "title": "Ağır Ceza İstinaf Son Günü",
                "case_number": "2026/45 E.",
                "law_type": "CMK",
                "rule_label": "CMK — İstinaf (2 Hafta)",
                "notification_date": "2026-07-10",
                "amount": 2,
                "unit": "weeks",
                "adli_tatil_uzatir": True,
            },
        )
        assert r_dl.status_code == 200, r_dl.text
        assert r_dl.json()["deadline"]["due_date"] == "2026-09-03"

        r_det = client.post(
            "/api/deadlines/detect-text",
            json={"text": "Gerekçeli kararın tebliğinden itibaren 2 hafta kesin süre içinde istinaf yolu açıktır."},
        )
        assert r_det.status_code == 200 and len(r_det.json()["matches"]) == 1
        print("[PASS] Kesin Sure Takvimi & Tensip/Karar Metninden Otomatik Sure Yakalama")

    print("\nTUM FAZ 3 TESTLERI BASARIYLA GECTI!")


if __name__ == "__main__":
    run_faz3_tests()
