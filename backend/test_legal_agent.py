import os
import sys
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="atahukuk_agent_test_"))
os.environ["DATABASE_URL"] = f"sqlite:///{(_tmp / 'test_agent.db').as_posix()}"

sys.path.insert(0, str(Path(__file__).resolve().parent))

import app.config as cfg  # noqa: E402

cfg.VAULT_DIR = _tmp / "vault"
cfg.VAULT_DIR.mkdir(parents=True, exist_ok=True)

from fastapi.testclient import TestClient  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.routers import documents as docs_router  # noqa: E402
from app.services.legal_agent import _verify_draft_citations  # noqa: E402
from app.services.legal_privacy import sanitize_legal_query  # noqa: E402

docs_router.VAULT_DIR = cfg.VAULT_DIR


def run_tests():
    # 1) legal_privacy.sanitize_legal_query testi
    raw_q = "Ahmet Yılmaz (12345678901, ahmet@test.com) 2024/1234 E. ve 2025/567 K. sayılı dosyada CMK 216 son söz verilmedi"
    clean_q = sanitize_legal_query(raw_q, extra_names=["Ahmet Yılmaz"])
    assert "12345678901" not in clean_q
    assert "ahmet@test.com" not in clean_q
    assert "2024/1234" not in clean_q
    assert "2025/567" not in clean_q
    assert "Ahmet Yılmaz" not in clean_q
    assert "CMK 216" in clean_q
    print("[PASS] legal_privacy.sanitize_legal_query (TCKN, E-posta, E./K., Taraf maskeli)")

    # 2) Hukuki Atıf Güvenliği (Halüsinasyon Yakalama) Testi
    audit_bad = _verify_draft_citations(
        draft_text="Yargıtay 1. CD 2023/9999 sayılı kararında bozma vermiştir.",
        case_facts="CMK 216 son söz verilmedi.",
        selected_refs=[{"tag": "[EMSAL-1]", "title": "Yargıtay 1. CD", "location_ref": "E. 2024/3142", "excerpt": "..."}],
        web_findings=[],
    )
    assert audit_bad["is_safe"] is False
    assert "2023/9999" in audit_bad["unverified_numbers"]

    audit_ok = _verify_draft_citations(
        draft_text="Yargıtay 1. CD 2024/3142 sayılı kararı uyarınca bozma gerekir.",
        case_facts="CMK 216 son söz verilmedi.",
        selected_refs=[{"tag": "[EMSAL-1]", "title": "Yargıtay 1. CD", "location_ref": "E. 2024/3142", "excerpt": "..."}],
        web_findings=[],
    )
    assert audit_ok["is_safe"] is True
    print("[PASS] Hukuki Atif Guvenligi (Uydurma karar no yakalandi, gercek karar no dogrulandi)")

    # 3) FastAPI + LangGraph /api/legal-agent/run ve /stream Testi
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

        # Örnek doğrulanmış emsal karar ekle
        assert client.post(
            "/api/precedents",
            json={
                "full_text": "T.C. YARGITAY 1. Ceza Dairesi Esas No: 2024/3142 Karar No: 2025/891 CMK 216 uyarınca sanığa son söz verilmemesi mutlak bozma sebebidir.",
                "client_side": "lehe",
            },
        ).status_code == 200

        r_st = client.get("/api/legal-agent/status")
        assert r_st.status_code == 200 and r_st.json()["langgraph_ready"] is True

        r_run = client.post(
            "/api/legal-agent/run",
            json={
                "case_facts": "Sanık Ahmet Yılmaz (12345678901) hakkında 2024/999 E. dosyasında CMK 216 son söz verilmeden ve hukuka aykırı delil ile mahkumiyet kuruldu.",
                "law_branch": "Ceza Hukuku",
                "client_role": "Sanık",
                "goal": "bozma_analizi",
                "use_web_search": True,
                "extra_mask_names": ["Ahmet Yılmaz"],
            },
        )
        assert r_run.status_code == 200, r_run.text
        data = r_run.json()
        assert len(data["bozma_warnings"]) >= 2
        assert len(data["selected_refs"]) >= 1
        assert "12345678901" not in " ".join(data["web_queries"])
        assert data["citation_audit"]["is_safe"] is True
        print(f"[PASS] LangGraph /api/legal-agent/run ({len(data['bozma_warnings'])} bozma sebebi, {len(data['selected_refs'])} kaynak)")

        # SSE streaming testi
        r_sse = client.post(
            "/api/legal-agent/stream",
            json={
                "case_facts": "Bilirkişi raporu çelişkili olmasına rağmen ek rapor alınmadan gerekçesiz karar verildi.",
                "goal": "bozma_analizi",
            },
        )
        assert r_sse.status_code == 200
        assert '"type": "complete"' in r_sse.text
        print("[PASS] LangGraph /api/legal-agent/stream (SSE canli akis dogrulandi)")

    print("\nTUM LEGAL-AGENT VE DEPLOY KONTROLLERI BASARIYLA GECTI!")


if __name__ == "__main__":
    run_tests()
