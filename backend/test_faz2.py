import os
import sys
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="atahukuk_bridge_test_"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_tmp / 'test_bridge.db').as_posix()}"

sys.path.insert(0, str(Path(__file__).resolve().parent))

import app.config as cfg  # noqa: E402

cfg.VAULT_DIR = _tmp / "vault"
cfg.VAULT_DIR.mkdir(parents=True, exist_ok=True)

from fastapi.testclient import TestClient  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.routers import documents as docs_router  # noqa: E402

docs_router.VAULT_DIR = cfg.VAULT_DIR


def run_bridge_tests():
    init_db()
    with TestClient(app) as client:
        r = client.post(
            "/api/auth/setup",
            json={
                "username": "yonetici",
                "full_name": "Av. Ata Yönetici",
                "email": "admin@atahukuk.com",
                "password": "GucluParola123!",
            },
        )
        assert r.status_code == 200

        tck_text = (
            "5237 SAYILI TÜRK CEZA KANUNU\n\n"
            "Madde 25 - (1) Gerek kendisine ve gerek başkasına ait bir hakka yönelmiş haksız saldırıyı defetmek...\n"
        )
        assert client.post(
            "/api/documents/create-text",
            json={
                "title": "5237 Sayılı Türk Ceza Kanunu",
                "content": tck_text,
                "library_type": "source",
                "source_category": "mevzuat",
                "law_branch": "Ceza Hukuku",
            },
        ).status_code == 200

        assert client.post(
            "/api/documents/create-text",
            json={
                "title": "Meşru Müdafaa Savunma Dilekçesi 2025",
                "content": "Sanık Ahmet Yılmaz hakkında meşru müdafaa savunması ve beraat talebi.",
                "library_type": "petition",
                "law_branch": "Ceza Hukuku",
            },
        ).status_code == 200

        r_comp = client.post(
            "/api/bridge/compile-prompt",
            json={
                "instruction": "Müvekkil Ahmet Yılmaz için TCK 25 meşru müdafaa savunması yaz.",
                "task_preset": "draft",
                "include_petitions": True,
                "source_categories": ["mevzuat", "doktrin"],
            },
        )
        assert r_comp.status_code == 200, r_comp.text
        comp = r_comp.json()
        assert "Ahmet Yılmaz" in comp["compiled_prompt"]
        assert "[TARAF_1]" not in comp["compiled_prompt"]
        assert len(comp["citations"]) >= 2
        print(f"[PASS] Maskesiz Pro Kopru Paket Derleme ({len(comp['citations'])} kaynak)")

    print("TUM TESTLER GECTI!")


if __name__ == "__main__":
    run_bridge_tests()
