import gc
import io
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

import docx
import pytesseract
from PIL import Image, ImageOps, ImageSequence
from pypdf import PdfReader
from striprtf.striprtf import rtf_to_text

from app.config import TESSERACT_CMD
from app.services.udf_service import parse_udf

if TESSERACT_CMD:
    pytesseract.pytesseract.tesseract_cmd = TESSERACT_CMD


SUPPORTED_EXTENSIONS = {
    ".udf",
    ".tif",
    ".tiff",
    ".pdf",
    ".docx",
    ".rtf",
    ".txt",
    ".md",
}


@dataclass
class ParsedDocument:
    full_text: str
    page_count: int
    ocr_used: bool = False
    pages: list[tuple[int, str]] = field(default_factory=list)


def _preprocess_for_ocr(img: Image.Image) -> Image.Image:
    gray = img.convert("L")
    gray = ImageOps.autocontrast(gray)
    w, h = gray.size
    # Çok büyük taramaları bellek (512 MB Render) güvenliği için sınırla; çok küçükleri büyüt
    max_dim = max(w, h)
    if max_dim > 2200:
        ratio = 2200.0 / max_dim
        gray = gray.resize((int(w * ratio), int(h * ratio)), Image.Resampling.LANCZOS)
    elif max_dim < 1000:
        gray = gray.resize((w * 2, h * 2), Image.Resampling.LANCZOS)
    return gray


def _ocr_image(img: Image.Image) -> str:
    if not TESSERACT_CMD:
        raise RuntimeError(
            "Tesseract OCR bulunamadı. Lütfen Tesseract kurulu olduğundan emin olun veya .env içinde TESSERACT_CMD yolunu belirtin."
        )
    processed = _preprocess_for_ocr(img)
    try:
        return pytesseract.image_to_string(processed, lang="tur+eng", config="--oem 3 --psm 6").strip()
    finally:
        processed.close()


def _parse_tiff_or_image(raw_bytes: bytes) -> ParsedDocument:
    pages: list[tuple[int, str]] = []
    started = time.monotonic()
    max_pages = 5
    max_seconds = 18.0
    with Image.open(io.BytesIO(raw_bytes)) as im:
        for idx, frame in enumerate(ImageSequence.Iterator(im), start=1):
            if idx > max_pages or (time.monotonic() - started) > max_seconds:
                break
            frame_copy = frame.copy()
            try:
                text = _ocr_image(frame_copy)
            finally:
                frame_copy.close()
            pages.append((idx, text))
            if idx % 2 == 0:
                gc.collect()

    combined_parts = []
    for page_no, page_text in pages:
        if len(pages) > 1:
            combined_parts.append(f"--- Sayfa {page_no} ---\n{page_text}")
        else:
            combined_parts.append(page_text)

    return ParsedDocument(
        full_text="\n\n".join(combined_parts).strip(),
        page_count=max(1, len(pages)),
        ocr_used=True,
        pages=pages,
    )


def _parse_pdf(raw_bytes: bytes) -> ParsedDocument:
    """
    Yalnızca metin katmanını hızlıca çıkarır; PDF içi gömülü görsellerde OCR çalıştırmaz
    (donma ve bellek taşmasını önlemek için). Tamamen görsel/taranmış PDF'leri tespit edip reddeder.
    """
    reader = PdfReader(io.BytesIO(raw_bytes))
    pages: list[tuple[int, str]] = []
    started = time.monotonic()
    total_pages = len(reader.pages)
    if total_pages > 250:
        raise ValueError(f"PDF çok büyük ({total_pages} sayfa — en fazla 250 sayfa kabul edilir, atlandı).")

    for idx, page in enumerate(reader.pages, start=1):
        if (time.monotonic() - started) > 18.0:
            raise ValueError("PDF ayrıştırma süresi aşıldı (takılma önlendi — atlandı).")
        txt = (page.extract_text() or "").strip()
        pages.append((idx, txt))

    combined = "\n\n".join(
        f"--- Sayfa {pno} ---\n{ptxt}" if len(pages) > 1 else ptxt for pno, ptxt in pages if ptxt
    ).strip()

    if len(combined) < 20:
        raise ValueError("Görsel tabanlı / taranmış PDF (metin katmanı yok) — donmayı önlemek için atlandı.")

    return ParsedDocument(
        full_text=combined,
        page_count=max(1, len(pages)),
        ocr_used=False,
        pages=pages,
    )


def _parse_docx(raw_bytes: bytes) -> ParsedDocument:
    document = docx.Document(io.BytesIO(raw_bytes))
    lines: list[str] = []
    for para in document.paragraphs:
        if para.text.strip():
            lines.append(para.text)
    for table in document.tables:
        for row in table.rows:
            row_cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if row_cells:
                lines.append(" | ".join(row_cells))
    full_text = "\n".join(lines).strip()
    page_count = max(1, (len(full_text) + 2499) // 2500)
    return ParsedDocument(full_text=full_text, page_count=page_count, ocr_used=False, pages=[(1, full_text)])


def _decode_text_bytes(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1254", "iso-8859-9", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def parse_document_bytes(filename: str, raw_bytes: bytes) -> ParsedDocument:
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"Desteklenmeyen dosya türü: {ext}")

    if ext == ".udf":
        text, page_count = parse_udf(raw_bytes)
        return ParsedDocument(full_text=text, page_count=page_count, ocr_used=False, pages=[(1, text)])
    if ext in {".tif", ".tiff", ".png", ".jpg", ".jpeg", ".bmp", ".webp"}:
        return _parse_tiff_or_image(raw_bytes)
    if ext == ".pdf":
        return _parse_pdf(raw_bytes)
    if ext == ".docx":
        return _parse_docx(raw_bytes)
    if ext == ".rtf":
        txt = rtf_to_text(_decode_text_bytes(raw_bytes)).strip()
        return ParsedDocument(full_text=txt, page_count=max(1, (len(txt) + 2499) // 2500), ocr_used=False, pages=[(1, txt)])

    txt = _decode_text_bytes(raw_bytes).strip()
    return ParsedDocument(full_text=txt, page_count=max(1, (len(txt) + 2499) // 2500), ocr_used=False, pages=[(1, txt)])


def build_docx(title: str, content_text: str) -> bytes:
    """Metni temiz biçimli .docx (Word) dosyası olarak üretir."""
    document = docx.Document()
    for line in (content_text or "").replace("\r\n", "\n").split("\n"):
        p = document.add_paragraph(line)
        for run in p.runs:
            run.font.name = "Times New Roman"
    buf = io.BytesIO()
    document.save(buf)
    return buf.getvalue()


@dataclass
class ChunkItem:
    chunk_index: int
    page_number: int | None
    article_ref: str
    heading: str
    content: str


_ARTICLE_SPLIT_RE = re.compile(
    r"(?m)^((?:Ek\s+|Geçici\s+)?Madde\s+\d+[A-Za-zÇĞİÖŞÜçğıöşü/\-]*\s*[-–:.]?.*)$",
    flags=re.IGNORECASE,
)


def chunk_document(
    parsed: ParsedDocument,
    library_type: str = "petition",
    source_category: str = "",
    max_chars: int = 1400,
) -> list[ChunkItem]:
    """
    Kanunlar için madde bütünlüğünü, kitap/TIF/PDF için sayfa numarasını koruyarak parçalar.
    """
    chunks: list[ChunkItem] = []

    # 1) Mevzuat / Kanun: Madde bazlı bölümleme
    if library_type == "source" and source_category == "mevzuat":
        matches = list(_ARTICLE_SPLIT_RE.finditer(parsed.full_text))
        if len(matches) >= 2:
            for idx, m in enumerate(matches):
                start = m.start()
                end = matches[idx + 1].start() if idx + 1 < len(matches) else len(parsed.full_text)
                block = parsed.full_text[start:end].strip()
                first_line = m.group(1).strip()
                ref_match = re.match(r"((?:Ek\s+|Geçici\s+)?Madde\s+\d+[A-Za-z0-9/\-]*)", first_line, re.IGNORECASE)
                article_ref = ref_match.group(1).strip() if ref_match else first_line[:60]
                if block:
                    chunks.append(
                        ChunkItem(
                            chunk_index=len(chunks),
                            page_number=None,
                            article_ref=article_ref,
                            heading=first_line[:220],
                            content=block,
                        )
                    )
            if chunks:
                return chunks

    # 2) Çok sayfalı belgeler (.tif, .pdf, kitaplar): Sayfa numarasını koru
    if len(parsed.pages) > 1:
        for page_no, page_text in parsed.pages:
            clean = (page_text or "").strip()
            if not clean:
                continue
            if len(clean) <= max_chars:
                chunks.append(
                    ChunkItem(
                        chunk_index=len(chunks),
                        page_number=page_no,
                        article_ref="",
                        heading=f"Sayfa {page_no}",
                        content=clean,
                    )
                )
            else:
                for sub_idx in range(0, len(clean), max_chars - 150):
                    part = clean[sub_idx : sub_idx + max_chars].strip()
                    if part:
                        chunks.append(
                            ChunkItem(
                                chunk_index=len(chunks),
                                page_number=page_no,
                                article_ref="",
                                heading=f"Sayfa {page_no}",
                                content=part,
                            )
                        )
        if chunks:
            return chunks

    # 3) Standart dilekçe / tek blok metin: Paragraf sınırlarına saygılı parçalama
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", parsed.full_text) if p.strip()]
    if not paragraphs and parsed.full_text.strip():
        paragraphs = [parsed.full_text.strip()]

    buf: list[str] = []
    buf_len = 0
    for para in paragraphs:
        if buf and buf_len + len(para) > max_chars:
            chunks.append(
                ChunkItem(
                    chunk_index=len(chunks),
                    page_number=1,
                    article_ref="",
                    heading=buf[0][:120],
                    content="\n\n".join(buf),
                )
            )
            buf = [para]
            buf_len = len(para)
        else:
            buf.append(para)
            buf_len += len(para) + 2

    if buf:
        chunks.append(
            ChunkItem(
                chunk_index=len(chunks),
                page_number=1,
                article_ref="",
                heading=buf[0][:120],
                content="\n\n".join(buf),
            )
        )

    return chunks
