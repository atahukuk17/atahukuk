import re
from datetime import date, timedelta

# Türkiye Resmi Tatilleri (Sabit + 2025-2028 Dini Bayramlar dahil)
FIXED_HOLIDAYS: set[tuple[int, int]] = {
    (1, 1),    # Yılbaşı
    (4, 23),   # Ulusal Egemenlik ve Çocuk Bayramı
    (5, 1),    # Emek ve Dayanışma Günü
    (5, 19),   # Atatürk'ü Anma, Gençlik ve Spor Bayramı
    (7, 15),   # Demokrasi ve Millî Birlik Günü
    (8, 30),   # Zafer Bayramı
    (10, 29),  # Cumhuriyet Bayramı
}

RELIGIOUS_HOLIDAYS: set[date] = {
    # 2025 Ramazan & Kurban Bayramı
    date(2025, 3, 30), date(2025, 3, 31), date(2025, 4, 1),
    date(2025, 6, 6), date(2025, 6, 7), date(2025, 6, 8), date(2025, 6, 9),
    # 2026 Ramazan & Kurban Bayramı
    date(2026, 3, 20), date(2026, 3, 21), date(2026, 3, 22),
    date(2026, 5, 27), date(2026, 5, 28), date(2026, 5, 29), date(2026, 5, 30),
    # 2027 Ramazan & Kurban Bayramı
    date(2027, 3, 9), date(2027, 3, 10), date(2027, 3, 11),
    date(2027, 5, 16), date(2027, 5, 17), date(2027, 5, 18), date(2027, 5, 19),
    # 2028 Ramazan & Kurban Bayramı
    date(2028, 2, 26), date(2028, 2, 27), date(2028, 2, 28),
    date(2028, 5, 5), date(2028, 5, 6), date(2028, 5, 7), date(2028, 5, 8),
}

DEADLINE_PRESETS: list[dict] = [
    {"key": "hmk_cevap", "law_type": "HMK", "label": "HMK — Cevap Dilekçesi (2 Hafta)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": True},
    {"key": "hmk_istinaf", "law_type": "HMK", "label": "HMK — İstinaf Başvuru Süresi (2 Hafta)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": True},
    {"key": "hmk_temyiz", "law_type": "HMK", "label": "HMK — Temyiz Başvuru Süresi (2 Hafta)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": True},
    {"key": "hmk_bilirkisi", "law_type": "HMK", "label": "HMK — Bilirkişi Raporuna Beyan/İtiraz (2 Hafta)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": True},
    {"key": "hmk_tedbir_itiraz", "law_type": "HMK", "label": "HMK — İhtiyati Tedbire İtiraz (1 Hafta - Adli Tatilde İşler)", "unit": "weeks", "amount": 1, "adli_tatil_uzatir": False},
    {"key": "cmk_istinaf", "law_type": "CMK", "label": "CMK — İstinaf / Temyiz / İtiraz (2 Hafta - 7499 sk.)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": True},
    {"key": "cmk_tutuklu", "law_type": "CMK", "label": "CMK — Tutuklu İş İtiraz / Kanun Yolu (2 Hafta - Adli Tatilde İşler)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": False},
    {"key": "iyuk_idare_dava", "law_type": "İYUK", "label": "İYUK — İdare Mahkemesi Dava Açma (60 Gün)", "unit": "days", "amount": 60, "adli_tatil_uzatir": True},
    {"key": "iyuk_vergi_dava", "law_type": "İYUK", "label": "İYUK — Vergi Mahkemesi Dava / İstinaf / Temyiz (30 Gün)", "unit": "days", "amount": 30, "adli_tatil_uzatir": True},
    {"key": "iik_itiraz", "law_type": "İİK", "label": "İİK — Genel Haciz Yoluyla Ödeme Emrine İtiraz (7 Gün - Adli Tatilde İşler)", "unit": "days", "amount": 7, "adli_tatil_uzatir": False},
    {"key": "iik_kambiyo", "law_type": "İİK", "label": "İİK — Kambiyo Senetlerine İtiraz / Şikayet (5 Gün - Adli Tatilde İşler)", "unit": "days", "amount": 5, "adli_tatil_uzatir": False},
    {"key": "is_istinaf", "law_type": "İş", "label": "İş Mahkemesi — İstinaf / Temyiz (2 Hafta - Adli Tatilde İşler)", "unit": "weeks", "amount": 2, "adli_tatil_uzatir": False},
]


def is_weekend_or_holiday(d: date) -> bool:
    if d.weekday() >= 5:  # Cumartesi=5, Pazar=6
        return True
    if (d.month, d.day) in FIXED_HOLIDAYS:
        return True
    if d in RELIGIOUS_HOLIDAYS:
        return True
    return False


def is_in_adli_tatil(d: date) -> bool:
    # 20 Temmuz - 31 Ağustos (dahil)
    return (d.month == 7 and d.day >= 20) or (d.month == 8)


def _add_months(d: date, months: int) -> date:
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    # Ay sonu düzeltmesi
    import calendar
    last_day = calendar.monthrange(y, m)[1]
    return date(y, m, min(d.day, last_day))


def calculate_legal_deadline(
    notification_date_str: str,
    amount: int,
    unit: str = "weeks",  # "days" | "weeks" | "months"
    law_type: str = "HMK",
    adli_tatil_uzatir: bool = True,
) -> dict:
    """
    Türk yargılama usulü kurallarına (HMK m. 92-93-104, CMK m. 39-331, İYUK m. 8-61)
    uygun kesin son gün hesabı yapar.
    """
    notif = date.fromisoformat(notification_date_str)
    notes: list[str] = [f"Tebliğ/Tefhim tarihi: {notif.strftime('%d.%m.%Y')} (tebliğ günü hesaba katılmaz)."]

    if unit == "weeks":
        raw_due = notif + timedelta(weeks=amount)
        notes.append(f"{amount} haftalık süre sonu (ham): {raw_due.strftime('%d.%m.%Y')}.")
    elif unit == "months":
        raw_due = _add_months(notif, amount)
        notes.append(f"{amount} aylık süre sonu (ham): {raw_due.strftime('%d.%m.%Y')}.")
    else:
        raw_due = notif + timedelta(days=amount)
        notes.append(f"{amount} günlük süre sonu (ham): {raw_due.strftime('%d.%m.%Y')}.")

    due = raw_due
    adli_tatil_applied = False
    holiday_shifted = False

    # Adli tatil uzatması (20 Temmuz - 31 Ağustos arasına rastlarsa)
    if adli_tatil_uzatir and is_in_adli_tatil(due):
        adli_tatil_applied = True
        if law_type.upper() == "CMK":
            # CMK m. 331/4: Adli tatilin bittiği günden itibaren 3 gün uzar -> 3 Eylül
            due = date(due.year, 9, 3)
            notes.append(f"CMK m. 331/4 uyarınca adli tatil nedeniyle 3 Eylül ({due.strftime('%d.%m.%Y')}) tarihine uzatıldı.")
        else:
            # HMK m. 104 / İYUK m. 61: Adli tatilin bittiği günden itibaren 1 hafta / 7 gün uzar -> 7 Eylül
            due = date(due.year, 9, 7)
            notes.append(f"{law_type} adli tatil kuralı uyarınca 7 Eylül ({due.strftime('%d.%m.%Y')}) tarihine uzatıldı.")

    # Hafta sonu / resmi tatil kaydırması
    while is_weekend_or_holiday(due):
        holiday_shifted = True
        due += timedelta(days=1)

    if holiday_shifted:
        notes.append(f"Son gün hafta sonu veya resmi tatile rastladığından takip eden ilk iş günü olan {due.strftime('%d.%m.%Y')} tarihine kaydırıldı.")

    today = date.today()
    days_remaining = (due - today).days

    return {
        "notification_date": notif.isoformat(),
        "raw_due_date": raw_due.isoformat(),
        "due_date": due.isoformat(),
        "due_date_tr": due.strftime("%d.%m.%Y"),
        "adli_tatil_applied": adli_tatil_applied,
        "holiday_shifted": holiday_shifted,
        "days_remaining": days_remaining,
        "explanation": " ".join(notes),
    }


def detect_durations_in_text(text: str) -> list[dict]:
    """Tensip zaptı, ara karar veya gerekçeli karar metnindeki süre ifadelerini otomatik yakalar."""
    matches = []
    pattern = re.compile(
        r"(\d{1,3})\s*(gün|günlük|hafta|haftalık|ay|aylık)\s*(?:kesin\s*)?(?:süre|içinde|içerisinde)",
        flags=re.IGNORECASE,
    )
    for m in pattern.finditer(text or ""):
        num = int(m.group(1))
        raw_unit = m.group(2).lower()
        unit = "days" if raw_unit.startswith("g") else ("weeks" if raw_unit.startswith("h") else "months")
        start = max(0, m.start() - 60)
        end = min(len(text), m.end() + 80)
        snippet = re.sub(r"\s+", " ", text[start:end]).strip()
        matches.append({"amount": num, "unit": unit, "matched": m.group(0), "snippet": snippet})
    return matches[:10]
