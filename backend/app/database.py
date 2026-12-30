from importlib.util import find_spec

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import DATABASE_URL


def _normalize_db_url(url: str) -> str:
    u = (url or "").strip()
    if u.startswith("postgres://"):
        u = "postgresql://" + u[len("postgres://"):]
    if u.startswith("postgresql://"):
        if find_spec("psycopg") is not None:
            u = "postgresql+psycopg://" + u[len("postgresql://"):]
        elif find_spec("psycopg2") is not None:
            u = "postgresql+psycopg2://" + u[len("postgresql://"):]
    return u


_DB_URL = _normalize_db_url(DATABASE_URL)
_IS_SQLITE = _DB_URL.startswith("sqlite")

connect_args = {"check_same_thread": False} if _IS_SQLITE else {}
engine_kwargs = {"connect_args": connect_args, "future": True}
if not _IS_SQLITE:
    engine_kwargs["pool_pre_ping"] = True
    engine_kwargs["pool_recycle"] = 300

engine = create_engine(_DB_URL, **engine_kwargs)

if _IS_SQLITE:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass


def init_db():
    import app.models  # noqa: F401
    from app.models import LegalClause

    Base.metadata.create_all(bind=engine)

    # Mevcut veritabanlarında yeni sütunlar yoksa güvenle ekle
    try:
        with engine.begin() as conn:
            if _IS_SQLITE:
                doc_cols = [r[1] for r in conn.execute(text("PRAGMA table_info(documents)")).fetchall()]
                if "encrypted_blob" not in doc_cols:
                    conn.execute(text("ALTER TABLE documents ADD COLUMN encrypted_blob BLOB"))
                inv_cols = [r[1] for r in conn.execute(text("PRAGMA table_info(invitations)")).fetchall()]
                if "invite_code" not in inv_cols:
                    conn.execute(text("ALTER TABLE invitations ADD COLUMN invite_code VARCHAR(32) NOT NULL DEFAULT ''"))
                if "max_uses" not in inv_cols:
                    conn.execute(text("ALTER TABLE invitations ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1"))
                if "used_count" not in inv_cols:
                    conn.execute(text("ALTER TABLE invitations ADD COLUMN used_count INTEGER NOT NULL DEFAULT 0"))
            else:
                conn.execute(text("ALTER TABLE documents ADD COLUMN IF NOT EXISTS encrypted_blob BYTEA"))
                conn.execute(text("ALTER TABLE invitations ADD COLUMN IF NOT EXISTS invite_code VARCHAR(32) NOT NULL DEFAULT ''"))
                conn.execute(text("ALTER TABLE invitations ADD COLUMN IF NOT EXISTS max_uses INTEGER NOT NULL DEFAULT 1"))
                conn.execute(text("ALTER TABLE invitations ADD COLUMN IF NOT EXISTS used_count INTEGER NOT NULL DEFAULT 0"))
    except Exception:
        pass

    if _IS_SQLITE:
        with engine.begin() as conn:
            conn.execute(
                text(
                    """
                    CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
                        doc_id UNINDEXED,
                        title,
                        content,
                        norm_title,
                        norm_content,
                        tags,
                        tokenize='unicode61 remove_diacritics 2'
                    );
                    """
                )
            )

    # İstenmeyen mevcut görsel (.jpg/.jpeg/.png/.bmp/.webp/.gif) kayıtlarını otomatik temizle
    try:
        with engine.begin() as conn:
            img_ids = [
                r[0]
                for r in conn.execute(
                    text("SELECT id FROM documents WHERE LOWER(file_ext) IN ('.jpg', '.jpeg', '.png', '.bmp', '.webp', '.gif')")
                ).fetchall()
            ]
            if img_ids:
                if _IS_SQLITE:
                    for iid in img_ids:
                        conn.execute(text("DELETE FROM documents_fts WHERE doc_id = :id"), {"id": iid})
                conn.execute(text("DELETE FROM documents WHERE LOWER(file_ext) IN ('.jpg', '.jpeg', '.png', '.bmp', '.webp', '.gif')"))
    except Exception:
        pass

    # Hazır Türk Hukuku usul bloklarını ilk açılışta bir kez ekle
    with SessionLocal() as db:
        if db.query(LegalClause).count() == 0:
            defaults = [
                LegalClause(
                    title="Yetki İtirazı (HMK m. 6 & m. 19)",
                    category="Usul İtirazları",
                    law_branch="Genel",
                    is_system=True,
                    content=(
                        "YETKİ İTİRAZIMIZ:\n"
                        "6100 sayılı HMK'nın 6. maddesi uyarınca genel yetkili mahkeme davalının yerleşim yeri mahkemesidir. "
                        "HMK m. 19 gereğince süresinde ileri sürdüğümüz yetki itirazımızın kabulü ile dosyanın yetkili "
                        "[YETKİLİ MAHKEME ADI] Mahkemesine gönderilmesine karar verilmesini talep ederiz."
                    ),
                ),
                LegalClause(
                    title="Zamanaşımı Def'i (TBK m. 146 / İlgili Mevzuat)",
                    category="Usul İtirazları",
                    law_branch="Borçlar / Tazminat Hukuku",
                    is_system=True,
                    content=(
                        "ZAMANAŞIMI DEF'İMİZ:\n"
                        "Dava konusu talep, kanunda öngörülen zamanaşımı sürelerinin dolmasından sonra ileri sürülmüş olup "
                        "esasa girilmeksizin öncelikle süresinde ileri sürdüğümüz zamanaşımı def'imiz doğrultusunda davanın "
                        "reddine karar verilmesi gerekmektedir."
                    ),
                ),
                LegalClause(
                    title="İhtiyati Tedbir Talebi (HMK m. 389 vd.)",
                    category="Geçici Hukuki Koruma",
                    law_branch="Genel",
                    is_system=True,
                    content=(
                        "İHTİYATİ TEDBİR TALEBİMİZ:\n"
                        "Mevcut durumda meydana gelebilecek bir değişme nedeniyle müvekkilin hakkının elde edilmesinin önemli "
                        "ölçüde zorlaşacağı yahut tamamen imkansız hale geleceği açık olduğundan, 6100 sayılı HMK'nın 389 ve "
                        "devamı maddeleri uyarınca telafisi güç zararların önlenmesi bakımından teminatsız olarak (mahkeme aksi "
                        "kanaatte ise uygun görülecek makul teminat mukabilinde) İHTİYATİ TEDBİR kararı verilmesini talep ederiz."
                    ),
                ),
                LegalClause(
                    title="Hukuka Aykırı Delil İtirazı (CMK m. 206/2-a & m. 217)",
                    category="Ceza Savunma Blokları",
                    law_branch="Ceza Hukuku",
                    is_system=True,
                    content=(
                        "HUKUKA AYKIRI DELİLLERİN HÜKME ESAS ALINAMAYACAĞI:\n"
                        "5271 sayılı CMK'nın 206/2-a ve 217/2. maddeleri ile Anayasa'nın 38/6. maddesi amir hükmü gereğince, "
                        "kanuna aykırı olarak elde edilmiş bulgular delil olarak kabul edilemez ve hükme esas alınamaz. "
                        "Usulüne uygun hakim kararı veya gecikmesinde sakınca bulunan hal şartları oluşmaksızın elde edilen "
                        "söz konusu delilin dosyadan çıkarılması ve değerlendirme dışı bırakılması zorunludur."
                    ),
                ),
                LegalClause(
                    title="Tutukluluğa İtiraz / Adli Kontrol Talebi (CMK m. 100, 101, 109)",
                    category="Ceza Savunma Blokları",
                    law_branch="Ceza Hukuku",
                    is_system=True,
                    content=(
                        "TUTUKLULUK TEDBİRİNİN ÖLÇÜSÜZLÜĞÜ VE TAHLİYE TALEBİ:\n"
                        "Tutuklama son çare (ultima ratio) niteliğinde bir koruma tedbiridir. Müvekkilin sabit ikametgah sahibi "
                        "olması, delillerin büyük ölçüde toplanmış bulunması ve kaçma yahut delil karartma şüphesini gösteren "
                        "somut olguların yokluğu karşısında CMK m. 100 ve m. 109 hükümleri uyarınca müvekkilin öncelikle "
                        "BİHAKKIN TAHLİYESİNE, mahkeme aksi kanaatte ise uygun görülecek adli kontrol tedbirleri uygulanmak "
                        "suretiyle tahliyesine karar verilmesini talep ederiz."
                    ),
                ),
                LegalClause(
                    title="Yargılama Giderleri ve Vekalet Ücreti Talebi",
                    category="Sonuç ve İstem Blokları",
                    law_branch="Genel",
                    is_system=True,
                    content=(
                        "Yargılama giderleri ile Avukatlık Asgari Ücret Tarifesi uyarınca belirlenecek vekalet ücretinin "
                        "karşı tarafa yükletilmesine karar verilmesini vekaleten saygıyla arz ve talep ederiz."
                    ),
                ),
            ]
            db.add_all(defaults)
            db.commit()
