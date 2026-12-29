import io
import xml.etree.ElementTree as ET
import zipfile


def parse_udf(raw_bytes: bytes) -> tuple[str, int]:
    """UYAP .udf (ZIP -> content.xml) dosyasını kayıpsız ayrıştırır."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        xml_name = None
        for name in zf.namelist():
            if name.lower().endswith("content.xml"):
                xml_name = name
                break
        if xml_name is None:
            raise ValueError("Geçersiz .udf dosyası: content.xml bulunamadı.")
        xml_bytes = zf.read(xml_name)

    root = ET.fromstring(xml_bytes)
    content_el = root.find("content")
    if content_el is not None and content_el.text:
        text = content_el.text.replace("\r\n", "\n").replace("\r", "\n")
    else:
        # Alternatif / eski şema fallback
        parts = [t.strip() for t in root.itertext() if t and t.strip()]
        text = "\n".join(parts)

    # Tahmini sayfa sayısı (~2500 karakter / sayfa)
    page_count = max(1, (len(text) + 2499) // 2500)
    return text.strip(), page_count


def _escape_cdata(text: str) -> str:
    return text.replace("]]>", "]]]]><![CDATA[>")


def _is_header_line(line: str, idx: int) -> bool:
    stripped = line.strip()
    if not stripped:
        return False
    if idx <= 4 and len(stripped) <= 120:
        upper_markers = [
            "MAHKEMESİ",
            "BAŞSAVCILIĞI",
            "BÖLGE ADLİYE",
            "YARGITAY",
            "DANIŞTAY",
            "İCRA MÜDÜRLÜĞÜ",
            "SAYIN BAŞKANLIĞINA",
            "SAYIN HAKİMLİĞİNE",
        ]
        if any(m in stripped.upper() for m in upper_markers):
            return True
    return False


def _is_section_heading(line: str) -> bool:
    stripped = line.strip().upper()
    headings = (
        "DAVACI",
        "DAVALI",
        "VEKİLİ",
        "SANIK",
        "MÜŞTEKİ",
        "ŞÜPHELİ",
        "MÜDAFİİ",
        "KONU",
        "AÇIKLAMALAR",
        "HUKUKİ NEDENLER",
        "HUKUKİ SEBEPLER",
        "HUKUKİ DELİLLER",
        "DELİLLER",
        "SONUÇ VE İSTEM",
        "NETİCE VE TALEP",
        "EKLER",
    )
    return any(stripped.startswith(h) for h in headings)


def build_udf(title: str, content_text: str) -> bytes:
    """
    Metni UYAP Doküman Editörü'nün doğrudan açıp imzalayabileceği standart .udf (ZIP + content.xml)
    formatında üretir. Tüm <paragraph> ve <content startOffset="" length="" /> değerleri birebir hesaplanır.
    """
    normalized = (content_text or "").replace("\r\n", "\n").replace("\r", "\n")
    if not normalized.strip():
        normalized = title or "AtaHukuk Dilekçe"
    if not normalized.endswith("\n"):
        normalized += "\n"

    lines = normalized.split("\n")
    # Son boş elemanı split("\n") kaynaklı tekrar etmemek için ayıkla
    if lines and lines[-1] == "":
        lines = lines[:-1]

    # Tekrar exact buffer inşa et ki karakter offset'leri %100 birebir tutsun
    buffer_parts: list[str] = []
    paragraph_xml_items: list[str] = []
    offset = 0

    for idx, line in enumerate(lines):
        # UYAP boş satırlarda bile en az 1 newline karakteri için length="1" bekler
        line_with_nl = line + "\n"
        buffer_parts.append(line_with_nl)
        line_len = len(line_with_nl)

        if _is_header_line(line, idx):
            # Alignment="1" -> Ortalanmış, bold="true"
            paragraph_xml_items.append(
                f'    <paragraph Alignment="1" LineSpacing="0.2" SpaceBelow="4.0">'
                f'<content startOffset="{offset}" length="{line_len}" bold="true" family="Times New Roman" size="12" />'
                f"</paragraph>"
            )
        elif _is_section_heading(line) and ":" in line:
            colon_idx = line.index(":") + 1
            rest_len = line_len - colon_idx
            paragraph_xml_items.append(
                f'    <paragraph Alignment="3" LineSpacing="0.15" SpaceBelow="3.0">'
                f'<content startOffset="{offset}" length="{colon_idx}" bold="true" family="Times New Roman" size="12" />'
                f'<content startOffset="{offset + colon_idx}" length="{rest_len}" bold="false" family="Times New Roman" size="12" />'
                f"</paragraph>"
            )
        elif _is_section_heading(line):
            paragraph_xml_items.append(
                f'    <paragraph Alignment="0" LineSpacing="0.15" SpaceAbove="6.0" SpaceBelow="3.0">'
                f'<content startOffset="{offset}" length="{line_len}" bold="true" family="Times New Roman" size="12" />'
                f"</paragraph>"
            )
        else:
            # Alignment="3" -> İki yana yaslı (Justified)
            paragraph_xml_items.append(
                f'    <paragraph Alignment="3" LineSpacing="0.15" SpaceBelow="2.0">'
                f'<content startOffset="{offset}" length="{line_len}" family="Times New Roman" size="12" />'
                f"</paragraph>"
            )

        offset += line_len

    final_buffer = "".join(buffer_parts)
    elements_block = "\n".join(paragraph_xml_items)

    content_xml = (
        '<?xml version="1.0" encoding="UTF-8" ?>\n'
        '<template format_id="1.8">\n'
        f"  <content><![CDATA[{_escape_cdata(final_buffer)}]]></content>\n"
        "  <properties>\n"
        '    <pageFormat mediaSizeName="1" leftMargin="42.51968479156494" rightMargin="42.51968479156494" '
        'topMargin="42.51968479156494" bottomMargin="42.51968479156494" paperOrientation="1" '
        'headerFOffset="20.0" footerFOffset="20.0" />\n'
        "  </properties>\n"
        '  <elements resolver="hvl-default">\n'
        f"{elements_block}\n"
        "  </elements>\n"
        "  <styles>\n"
        '    <style name="default" description="Geçerli" family="Times New Roman" size="12" bold="false" '
        'italic="false" foreground="-13421773" '
        'FONT_ATTRIBUTE_KEY="javax.swing.plaf.FontUIResource[family=Times New Roman,name=Times New Roman,style=plain,size=12]" />\n'
        '    <style name="hvl-default" family="Times New Roman" size="12" description="Gövde" />\n'
        "  </styles>\n"
        "</template>\n"
    )

    out_buf = io.BytesIO()
    with zipfile.ZipFile(out_buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("content.xml", content_xml.encode("utf-8"))
    return out_buf.getvalue()
