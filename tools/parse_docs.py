"""Convert local STRATA source documents to UTF-8 JSON with source locations."""

import argparse
import codecs
import csv
import io
import json
import os
import re
import subprocess
import sys
import tempfile
from contextlib import ExitStack
from datetime import date, time, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile


class ParseError(Exception):
    pass


def decode_text(path, encoding):
    data = path.read_bytes()
    if encoding:
        candidates = [encoding]
    elif data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        candidates = ["utf-32"]
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        candidates = ["utf-16"]
    else:
        candidates = ["utf-8-sig", "cp949"]
    for name in candidates:
        try:
            text = data.decode(name)
        except UnicodeDecodeError:
            continue
        if "\x00" in text:
            raise ParseError("텍스트에 NUL 문자가 있습니다. 원본 형식과 --encoding을 확인하세요.")
        return text, name
    raise ParseError("문자 인코딩을 읽을 수 없습니다. --encoding으로 지정하세요.")


def text_block(lines, start, end, kind="paragraph"):
    return {"type": kind, "line_start": start + 1, "line_end": end,
            "text": "\n".join(lines[start:end])}


HEADING = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*$)")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")


def md_cells(line):
    # Strip only unescaped edge separators and retain backslashes for other syntax.
    raw = line.strip()
    if raw.startswith("|"):
        raw = raw[1:]
    if raw.endswith("|") and not raw.endswith(r"\|"):
        raw = raw[:-1]
    return [re.sub(r"\\\|", "|", s.strip()) for s in re.split(r"(?<!\\)\|", raw)]


def is_table(lines, i):
    if i + 1 >= len(lines) or "|" not in lines[i]:
        return False
    separator = md_cells(lines[i + 1])
    return len(separator) == len(md_cells(lines[i])) and all(
        re.fullmatch(r":?-+:?", cell) for cell in separator)


def parse_lines(text, markdown):
    lines = text.splitlines()
    blocks = []
    i = 0
    while i < len(lines):
        start = i
        if not lines[i].strip():
            i += 1
            continue
        fence = FENCE.match(lines[i]) if markdown else None
        heading = HEADING.match(lines[i]) if markdown else None
        if fence:
            marker = fence.group(1)
            closing = re.compile(r"^ {0,3}" + marker[0] + "{%d,}" % len(marker) + r"\s*$")
            i += 1
            while i < len(lines) and not closing.match(lines[i]):
                i += 1
            i = min(len(lines), i + 1)
            blocks.append(text_block(lines, start, i, "code"))
        elif heading:
            i += 1
            label = re.sub(r"\s+#+\s*$", "", heading.group(2) or "").strip()
            blocks.append(dict(text_block(lines, start, i, "heading"),
                               level=len(heading.group(1)), title=label))
        elif markdown and is_table(lines, i):
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                i += 1
            rows = [{"line": n + 1, "values": md_cells(lines[n])}
                    for n in [start, *range(start + 2, i)]]
            blocks.append(dict(text_block(lines, start, i, "table"), rows=rows))
        else:
            i += 1
            while i < len(lines) and lines[i].strip():
                if markdown and (HEADING.match(lines[i]) or FENCE.match(lines[i]) or is_table(lines, i)):
                    break
                i += 1
            blocks.append(text_block(lines, start, i))
    return blocks


def parse_delimited(text, delimiter):
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
    rows = []
    try:
        while True:
            start = reader.line_num + 1
            values = next(reader, None)
            if values is None:
                break
            rows.append({"row": len(rows) + 1, "line_start": start,
                         "line_end": reader.line_num, "values": values})
    except csv.Error:
        raise ParseError(f"CSV 인용부호 또는 필드 구조를 확인하세요 (줄 {reader.line_num}).") from None
    return [{"type": "table", "rows": rows}]


def parse_xlsx(path):
    try:
        import openpyxl
    except ImportError:
        raise ParseError("XLSX 변환에는 openpyxl이 필요합니다.") from None
    book = openpyxl.load_workbook(path, read_only=True, data_only=False)
    blocks = []
    try:
        for sheet in book:
            # Some writers incorrectly advertise the used range as A1:A1.
            sheet.reset_dimensions()
            rows = []
            for row_number, row in enumerate(sheet.rows, 1):
                cells = []
                for cell in row:
                    if cell.value is None:
                        continue
                    value = cell.value
                    if isinstance(value, (date, time)):
                        value = value.isoformat()
                    elif isinstance(value, timedelta):
                        value = str(value)
                    elif cell.data_type == "f" and not isinstance(value, str):
                        value = getattr(value, "text", None) or dict(value)
                    cells.append({"address": cell.coordinate, "kind": cell.data_type, "value": value})
                if cells:
                    rows.append({"row": row_number, "cells": cells})
            blocks.append({"type": "table", "sheet": sheet.title, "rows": rows})
    finally:
        book.close()
    return blocks


WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def word_paragraph(node):
    parts = []
    for item in node.iter():
        if item.tag == WORD + "t":
            parts.append(item.text or "")
        elif item.tag == WORD + "tab":
            parts.append("\t")
        elif item.tag in (WORD + "br", WORD + "cr"):
            parts.append("\n")
    style = node.find(f"{WORD}pPr/{WORD}pStyle")
    return "".join(parts), style.get(WORD + "val", "") if style is not None else ""


def word_blocks(parent):
    blocks = []
    for n, node in enumerate(parent, 1):
        if node.tag == WORD + "p":
            text, style = word_paragraph(node)
            kind = "heading" if re.fullmatch(r"(Title|Subtitle|Heading\s*[1-9])", style, re.I) else "paragraph"
            blocks.append({"type": kind, "position": n, "style": style, "text": text})
        elif node.tag == WORD + "tbl":
            rows = []
            for row_num, row in enumerate(node.findall(WORD + "tr"), 1):
                cells = []
                for col_num, cell in enumerate(row.findall(WORD + "tc"), 1):
                    cells.append({"cell": col_num, "blocks": word_blocks(cell)})
                rows.append({"row": row_num, "cells": cells})
            blocks.append({"type": "table", "position": n, "rows": rows})
        elif node.tag in (WORD + "sdt", WORD + "sdtContent", WORD + "customXml"):
            blocks.append({"type": "group", "position": n, "blocks": word_blocks(node)})
    return blocks


def parse_docx(path):
    with ZipFile(path) as archive:
        body = ET.fromstring(archive.read("word/document.xml")).find(WORD + "body")
        if body is None:
            raise ParseError("DOCX 본문을 찾을 수 없습니다.")
        return word_blocks(body)


def recognize_korean(image_bytes):
    if os.name != "nt":
        raise ParseError("--ocr에는 Windows 한국어 OCR이 필요합니다.")
    command = ["powershell.exe", "-NoProfile", "-NonInteractive", "-File",
               str(Path(__file__).with_name("parse_ocr.ps1").resolve())]
    try:
        proc = subprocess.run(command, input=image_bytes, capture_output=True, timeout=60,
                              creationflags=subprocess.CREATE_NO_WINDOW)
    except subprocess.TimeoutExpired:
        raise ParseError("이미지의 한국어 OCR 처리 시간이 60초를 넘었습니다.") from None
    if proc.returncode == 3:
        raise ParseError("Windows 한국어 OCR 언어 기능을 확인하세요.")
    if proc.returncode:
        raise ParseError("Windows 한국어 OCR을 실행하지 못했습니다. Windows PowerShell 스크립트 실행 권한을 확인하세요.")
    return {"text_extraction": "ocr", "ocr_language": "ko", "text": proc.stdout.decode("utf-8").strip()}


def parse_pdf(path, ocr):
    try:
        from pypdf import PdfReader
    except ImportError:
        raise ParseError("PDF 변환에는 pypdf가 필요합니다.") from None
    reader = PdfReader(path)
    if reader.is_encrypted:
        raise ParseError("암호화된 PDF를 읽을 수 없습니다.")
    pages = []
    render_doc = None
    with ExitStack() as stack:
        for number, page in enumerate(reader.pages, 1):
            text = page.extract_text() or ""
            block = {"type": "page", "page": number, "text": text,
                     "text_extraction": "embedded" if text.strip() else "none"}
            if ocr and not text.strip():
                if render_doc is None:
                    try:
                        import pymupdf
                    except ImportError:
                        raise ParseError("스캔 PDF의 OCR에는 PyMuPDF가 필요합니다.") from None
                    render_doc = stack.enter_context(pymupdf.open(path))
                render_page = render_doc[number - 1]
                scale = min(2.5, 4096 / max(render_page.rect.width, render_page.rect.height))
                bitmap = render_page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
                block.update(recognize_korean(bitmap.tobytes("png")))
            pages.append(block)
    return pages


def slide_shapes(shapes):
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    blocks = []
    for shape in shapes:
        item = {"shape_id": shape.shape_id, "name": shape.name}
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            item.update(type="group", blocks=slide_shapes(shape.shapes))
        elif shape.has_table:
            rows = []
            for n, row in enumerate(shape.table.rows, 1):
                rows.append({"row": n, "values": [cell.text for cell in row.cells]})
            item.update(type="table", rows=rows)
        elif shape.has_text_frame:
            paragraphs = [{"paragraph": n, "level": p.level, "text": p.text}
                          for n, p in enumerate(shape.text_frame.paragraphs, 1)]
            item.update(type="text", paragraphs=paragraphs)
        else:
            item.update(type="shape", kind=shape.shape_type.name)
        blocks.append(item)
    return blocks


def parse_pptx(path):
    try:
        from pptx import Presentation
    except ImportError:
        raise ParseError("PPTX 변환에는 python-pptx가 필요합니다.") from None
    slides = Presentation(path).slides
    blocks = []
    for number, slide in enumerate(slides, 1):
        title = slide.shapes.title
        blocks.append({"type": "slide", "slide": number, "title": title.text if title is not None else "",
                       "blocks": slide_shapes(slide.shapes)})
    return blocks


def parse_svg(path):
    root = ET.parse(path).getroot()
    if root.tag.rsplit("}", 1)[-1] != "svg":
        raise ParseError("SVG 루트 요소를 찾을 수 없습니다.")
    items = []
    for n, node in enumerate(root.iter(), 1):
        tag = node.tag.rsplit("}", 1)[-1]
        if tag in {"text", "title", "desc"}:
            items.append({"type": tag, "element": n, "id": node.get("id"),
                          "x": node.get("x"), "y": node.get("y"), "text": "".join(node.itertext())})
    return [{"type": "diagram", "viewBox": root.get("viewBox"), "labels": items}]


def parse_image(path, ocr):
    try:
        from PIL import Image, ImageOps
    except ImportError:
        raise ParseError("이미지 크기 확인에는 Pillow가 필요합니다.") from None
    with Image.open(path) as image:
        block = {"type": "image", "image_format": image.format, "width": image.width,
                 "height": image.height, "text_extraction": "none"}
        if ocr:
            normalized = ImageOps.exif_transpose(image).convert("RGB")
            normalized.thumbnail((4096, 4096))
            with io.BytesIO() as stream:
                normalized.save(stream, format="PNG")
                block.update(recognize_korean(stream.getvalue()))
        return [block]


def parse(path, encoding, ocr):
    ext = path.suffix.lower()
    doc = {"source": path.name, "format": ext.lstrip(".")}
    if ext in {".txt", ".md", ".csv", ".tsv", ".json"}:
        text, doc["encoding"] = decode_text(path, encoding)
        if ext in {".csv", ".tsv"}:
            blocks = parse_delimited(text, "\t" if ext == ".tsv" else ",")
        elif ext == ".json":
            try:
                value = json.loads(text)
            except json.JSONDecodeError as error:
                raise ParseError(f"JSON 문법을 확인하세요 (줄 {error.lineno}, 열 {error.colno}).") from None
            blocks = [{"type": "json", "pointer": "", "value": value}]
        else:
            blocks = parse_lines(text, ext == ".md")
    elif ext == ".xlsx":
        blocks = parse_xlsx(path)
    elif ext == ".docx":
        blocks = parse_docx(path)
    elif ext == ".pdf":
        blocks = parse_pdf(path, ocr)
    elif ext == ".pptx":
        blocks = parse_pptx(path)
    elif ext == ".svg":
        blocks = parse_svg(path)
    elif ext in {".jpg", ".jpeg", ".png"}:
        blocks = parse_image(path, ocr)
    else:
        raise ParseError(f"지원하지 않는 확장자입니다 ({ext or '확장자 없음'}).")
    doc["blocks"] = blocks
    return doc


def write_result(result, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent,
                                         delete=False) as temp:
            temp_path = Path(temp.name)
            json.dump(result, temp, ensure_ascii=False, indent=2, allow_nan=False)
            temp.write("\n")
        os.replace(temp_path, target)
    finally:
        if temp_path:
            temp_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path, nargs="+")
    parser.add_argument("-o", "--output", type=Path, required=True)
    parser.add_argument("--encoding", help="텍스트 원본 인코딩 강제 지정")
    parser.add_argument("--ocr", action="store_true", help="이미지와 텍스트가 없는 PDF 페이지에 Windows 한국어 OCR 적용")
    args = parser.parse_args()
    try:
        if args.output.suffix.lower() != ".json":
            raise ParseError("출력 파일 확장자는 .json이어야 합니다.")
        if any(path.resolve() == args.output.resolve() for path in args.sources):
            raise ParseError("입력과 출력 파일의 경로가 같습니다.")
        if args.encoding:
            codecs.lookup(args.encoding)
        docs = []
        for path in args.sources:
            if not path.is_file():
                raise ParseError(f"입력 파일을 찾을 수 없습니다 ({path.name}).")
            docs.append(parse(path, args.encoding, args.ocr))
        write_result({"documents": docs}, args.output)
    except ParseError as error:
        parser.exit(1, f"변환 실패: {error}\n")
    except (OSError, LookupError, ValueError, BadZipFile, ET.ParseError) as error:
        parser.exit(1, f"변환 실패: 파일 형식, 인코딩, 경로를 확인하세요 ({type(error).__name__}).\n")
    except Exception as error:
        # Third-party readers may include source text in exception messages.
        parser.exit(1, f"변환 실패: 문서를 읽을 수 없습니다 ({type(error).__name__}).\n")
    print(f"{len(docs)}개 문서를 JSON 파일에 저장했습니다.")


if __name__ == "__main__":
    sys.exit(main())
