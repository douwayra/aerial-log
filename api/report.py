from __future__ import annotations

import base64
import binascii
import json
import re
from datetime import datetime
from http.server import BaseHTTPRequestHandler
from io import BytesIO
from typing import Any
from urllib.parse import quote, urlsplit
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


MAX_REQUEST_BYTES = 3_900_000
MAX_REPORT_TEXT_CHARS = 150_000
MAX_SECTION_CHARS = 12_000
MAX_SECTIONS = 40
MAX_TABLES = 40
MAX_TABLE_ROWS = 100
MAX_TABLE_COLUMNS = 8
MAX_TABLE_CELL_CHARS = 500
MAX_CHARTS = 16
MAX_CHART_BYTES = 700_000
MAX_LOGO_BYTES = 300_000

INK = colors.HexColor("#13222b")
TEAL = colors.HexColor("#0f6b8a")
MUTED = colors.HexColor("#647681")
PALE = colors.HexColor("#edf3f5")


class ReportInputError(ValueError):
    pass


TEXT_REPLACEMENTS = str.maketrans({
    "\u00a0": " ",
    "\u202f": " ",
    "\u2007": " ",
    "\u2212": "-",
    "\u2192": "->",
    "\u2190": "<-",
    "\u21c4": "<->",
    "\u0394": "Delta ",
    "\u2265": ">=",
    "\u2264": "<=",
    "\u2260": "!=",
    "\u2713": "OK",
    "\u2714": "OK",
    "\u2705": "OK",
    "\u2715": "X",
    "\u2716": "X",
    "\u2717": "X",
    "\u274c": "X",
    "\u26a0": "!",
    "\ufe0f": "",
    "\u2728": "",
})

STATUS_CELL_COLORS = {
    "ALERT": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "ERROR": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "MISMATCH": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "ÉCART": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "MISSING": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "ABSENT": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "REGRESSION": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "RÉGRESSION": (colors.HexColor("#fde8e8"), colors.HexColor("#991b1b")),
    "WARN": (colors.HexColor("#fef3c7"), colors.HexColor("#92400e")),
    "MODIFIÉ": (colors.HexColor("#fef3c7"), colors.HexColor("#92400e")),
    "CHANGED": (colors.HexColor("#fef3c7"), colors.HexColor("#92400e")),
    "AJOUTÉ (B)": (colors.HexColor("#fef3c7"), colors.HexColor("#92400e")),
    "ABSENT (B)": (colors.HexColor("#fef3c7"), colors.HexColor("#92400e")),
    "MISSING_PHASE": (colors.HexColor("#f1f5f9"), colors.HexColor("#475569")),
    "PHASE ABSENTE": (colors.HexColor("#f1f5f9"), colors.HexColor("#475569")),
    "OK": (colors.HexColor("#dcfce7"), colors.HexColor("#166534")),
    "CONFORME": (colors.HexColor("#dcfce7"), colors.HexColor("#166534")),
    "MATCH": (colors.HexColor("#dcfce7"), colors.HexColor("#166534")),
    "AMÉLIORATION": (colors.HexColor("#dcfce7"), colors.HexColor("#166534")),
    "IMPROVED": (colors.HexColor("#dcfce7"), colors.HexColor("#166534")),
}


def _clean_text(value: Any, field: str, max_length: int) -> str:
    if not isinstance(value, str):
        raise ReportInputError(f"Le champ {field} doit être du texte.")
    value = value.translate(TEXT_REPLACEMENTS)
    value = "".join(char for char in value if char in "\n\t" or ord(char) >= 32)
    if len(value) > max_length:
        raise ReportInputError(f"Le champ {field} dépasse la taille autorisée.")
    return value.strip().encode("cp1252", errors="replace").decode("cp1252")


def _decode_image(data_url: Any, field: str, max_bytes: int) -> bytes:
    if not isinstance(data_url, str):
        raise ReportInputError(f"L’image {field} est manquante.")
    match = re.fullmatch(r"data:image/(png|jpeg);base64,([A-Za-z0-9+/=]+)", data_url)
    if not match:
        raise ReportInputError(f"Le format de l’image {field} est invalide.")
    try:
        content = base64.b64decode(match.group(2), validate=True)
    except binascii.Error as error:
        raise ReportInputError(f"L’image {field} est invalide.") from error
    if len(content) > max_bytes:
        raise ReportInputError(f"L’image {field} dépasse la taille autorisée.")
    image_type = match.group(1)
    if image_type == "png" and not content.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ReportInputError(f"L’image {field} n’est pas un PNG valide.")
    if image_type == "jpeg" and not content.startswith(b"\xff\xd8"):
        raise ReportInputError(f"L’image {field} n’est pas un JPEG valide.")
    return content


def _validate_report(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ReportInputError("Le contenu du rapport est invalide.")

    module = payload.get("module")
    if not isinstance(module, str) or module not in {"hardware", "fastlog"}:
        raise ReportInputError("Le module du rapport est invalide.")

    file_name = _clean_text(payload.get("fileName"), "fileName", 180)
    profile_name = _clean_text(payload.get("profileName", ""), "profileName", 120)
    if not file_name:
        raise ReportInputError("Le nom du fichier est obligatoire.")

    raw_sections = payload.get("sections")
    if not isinstance(raw_sections, list) or len(raw_sections) > MAX_SECTIONS:
        raise ReportInputError("Le nombre de sections du rapport est invalide.")

    sections = []
    total_text_chars = 0
    total_tables = 0
    for raw_section in raw_sections:
        if not isinstance(raw_section, dict):
            raise ReportInputError("Une section du rapport est invalide.")
        title = _clean_text(raw_section.get("title"), "title", 100)
        text = _clean_text(raw_section.get("text", ""), "text", MAX_SECTION_CHARS)
        total_text_chars += len(text)

        raw_tables = raw_section.get("tables", [])
        if not isinstance(raw_tables, list):
            raise ReportInputError("Les tableaux d’une section sont invalides.")
        tables = []
        for raw_table in raw_tables:
            total_tables += 1
            if total_tables > MAX_TABLES or not isinstance(raw_table, dict):
                raise ReportInputError("Le nombre ou le format des tableaux est invalide.")
            table_title = _clean_text(raw_table.get("title", ""), "table title", 100)
            raw_headers = raw_table.get("headers", [])
            raw_rows = raw_table.get("rows")
            if (
                not isinstance(raw_headers, list)
                or not isinstance(raw_rows, list)
                or len(raw_rows) > MAX_TABLE_ROWS
                or len(raw_headers) > MAX_TABLE_COLUMNS
            ):
                raise ReportInputError("La structure d’un tableau est invalide.")
            headers = [
                _clean_text(value, "table header", MAX_TABLE_CELL_CHARS)
                for value in raw_headers
            ]
            rows = []
            for raw_row in raw_rows:
                if not isinstance(raw_row, list) or not raw_row or len(raw_row) > MAX_TABLE_COLUMNS:
                    raise ReportInputError("Une ligne de tableau est invalide.")
                row = [
                    _clean_text(value, "table cell", MAX_TABLE_CELL_CHARS)
                    for value in raw_row
                ]
                rows.append(row)
            if not headers and not rows:
                raise ReportInputError("Un tableau ne contient aucune donnée.")
            total_text_chars += len(table_title)
            total_text_chars += sum(map(len, headers))
            total_text_chars += sum(len(cell) for row in rows for cell in row)
            tables.append({"title": table_title, "headers": headers, "rows": rows})

        sections.append({
            "title": title or "Résultats",
            "text": text,
            "tables": tables,
        })

    if total_text_chars > MAX_REPORT_TEXT_CHARS:
        raise ReportInputError("Le contenu textuel du rapport dépasse la taille autorisée.")

    raw_charts = payload.get("charts", [])
    if not isinstance(raw_charts, list) or len(raw_charts) > MAX_CHARTS:
        raise ReportInputError("Le nombre de graphiques du rapport est invalide.")

    charts = []
    total_chart_bytes = 0
    for raw_chart in raw_charts:
        if not isinstance(raw_chart, dict):
            raise ReportInputError("Un graphique du rapport est invalide.")
        title = _clean_text(raw_chart.get("title", "Graphique"), "chart title", 100)
        content = _decode_image(raw_chart.get("dataUrl"), "graphique", MAX_CHART_BYTES)
        total_chart_bytes += len(content)
        charts.append({"title": title, "content": content})

    if total_chart_bytes > 2_400_000:
        raise ReportInputError("Les graphiques dépassent la taille totale autorisée.")

    if not any(section["text"] or section["tables"] for section in sections) and not charts:
        raise ReportInputError("Aucun résultat d’analyse n’est prêt à exporter.")

    logo = _decode_image(payload.get("logoDataUrl"), "logo", MAX_LOGO_BYTES)
    return {
        "module": module,
        "file_name": file_name,
        "profile_name": profile_name,
        "sections": sections,
        "charts": charts,
        "logo": logo,
    }


def _render_pdf(report: dict[str, Any]) -> bytes:
    module_title = "Hardware Report" if report["module"] == "hardware" else "FastLog"
    output = BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=A4,
        rightMargin=18 * mm,
        leftMargin=18 * mm,
        topMargin=34 * mm,
        bottomMargin=20 * mm,
        title=f"Rapport {module_title}",
        author="Aerial Log",
    )
    base_styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "AerialTitle",
        parent=base_styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=24,
        leading=29,
        alignment=TA_LEFT,
        textColor=INK,
        spaceAfter=5 * mm,
    )
    subtitle_style = ParagraphStyle(
        "AerialSubtitle",
        parent=base_styles["Normal"],
        fontSize=10,
        leading=15,
        textColor=MUTED,
        spaceAfter=7 * mm,
    )
    section_style = ParagraphStyle(
        "AerialSection",
        parent=base_styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=13,
        leading=17,
        textColor=TEAL,
        spaceBefore=5 * mm,
        spaceAfter=2 * mm,
        keepWithNext=True,
    )
    body_style = ParagraphStyle(
        "AerialBody",
        parent=base_styles["BodyText"],
        fontName="Helvetica",
        fontSize=9,
        leading=13,
        textColor=INK,
        spaceAfter=2 * mm,
        wordWrap="CJK",
    )
    table_cell_style = ParagraphStyle(
        "AerialTableCell",
        parent=body_style,
        fontSize=7.5,
        leading=9.5,
        spaceAfter=0,
    )
    table_header_style = ParagraphStyle(
        "AerialTableHeader",
        parent=table_cell_style,
        fontName="Helvetica-Bold",
        textColor=colors.white,
    )
    label_style = ParagraphStyle(
        "AerialLabel",
        parent=body_style,
        fontName="Helvetica-Bold",
        fontSize=8,
        textColor=MUTED,
    )

    story = [
        Paragraph(f"Rapport {escape(module_title)}", title_style),
        Paragraph(
            "Synthèse de l’analyse de vol générée par Aerial Log.",
            subtitle_style,
        ),
    ]

    metadata = [
        [Paragraph("FICHIER ANALYSÉ", label_style), Paragraph(escape(report["file_name"]), body_style)],
        [
            Paragraph("PROFIL DRONE", label_style),
            Paragraph(escape(report["profile_name"] or "Non renseigné"), body_style),
        ],
        [
            Paragraph("GÉNÉRÉ LE", label_style),
            Paragraph(datetime.now().astimezone().strftime("%d/%m/%Y à %H:%M"), body_style),
        ],
    ]
    table = Table(metadata, colWidths=[38 * mm, 130 * mm], hAlign="LEFT")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), PALE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LINEBELOW", (0, 0), (-1, -2), 0.5, colors.white),
    ]))
    story.extend([table, Spacer(1, 5 * mm)])

    for section in report["sections"]:
        story.append(Paragraph(escape(section["title"]), section_style))
        lines = section["text"].splitlines()
        for line in lines:
            line = line.strip()
            if line:
                story.append(Paragraph(escape(line), body_style))
            else:
                story.append(Spacer(1, 2 * mm))
        for table_data in section["tables"]:
            headers = table_data["headers"]
            rows = table_data["rows"]
            if table_data["title"]:
                story.append(Paragraph(escape(table_data["title"]), label_style))
            column_count = max(
                len(headers),
                max((len(row) for row in rows), default=0),
            )
            table_rows = []
            if headers:
                table_rows.append([
                    Paragraph(escape(value).replace("\n", "<br/>"), table_header_style)
                    for value in headers + [""] * (column_count - len(headers))
                ])
            status_cell_styles = []
            row_offset = 1 if headers else 0
            for row_idx, row in enumerate(rows):
                padded = row + [""] * (column_count - len(row))
                cells = []
                for col_idx, value in enumerate(padded):
                    badge_colors = STATUS_CELL_COLORS.get(value.strip().upper())
                    if badge_colors:
                        bg_color, fg_color = badge_colors
                        cell_style = ParagraphStyle(
                            f"AerialStatus_{row_idx}_{col_idx}",
                            parent=table_cell_style,
                            fontName="Helvetica-Bold",
                            textColor=fg_color,
                        )
                        status_cell_styles.append(
                            ("BACKGROUND", (col_idx, row_idx + row_offset), (col_idx, row_idx + row_offset), bg_color)
                        )
                        cells.append(Paragraph(escape(value).replace("\n", "<br/>"), cell_style))
                    else:
                        cells.append(Paragraph(escape(value).replace("\n", "<br/>"), table_cell_style))
                table_rows.append(cells)

            table_style = [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#cbd6db")),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
            if headers:
                table_style.append(("BACKGROUND", (0, 0), (-1, 0), TEAL))
                if len(table_rows) > 1:
                    table_style.append(
                        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, PALE])
                    )
            else:
                table_style.append(
                    ("ROWBACKGROUNDS", (0, 0), (-1, -1), [colors.white, PALE])
                )
            table_style.extend(status_cell_styles)

            column_widths = [document.width / column_count] * column_count
            if column_count == 2:
                column_widths = [48 * mm, document.width - 48 * mm]
            elif column_count == 3:
                column_widths = [
                    document.width * 0.44,
                    document.width * 0.34,
                    document.width * 0.22,
                ]
            elif column_count == 4:
                column_widths = [
                    document.width * 0.40,
                    document.width * 0.22,
                    document.width * 0.22,
                    document.width * 0.16,
                ]
            elif column_count == 5:
                column_widths = [
                    document.width * 0.34,
                    document.width * 0.16,
                    document.width * 0.16,
                    document.width * 0.20,
                    document.width * 0.14,
                ]
            elif column_count == 6:
                column_widths = [
                    document.width * 0.16,
                    document.width * 0.26,
                    document.width * 0.17,
                    document.width * 0.17,
                    document.width * 0.12,
                    document.width * 0.12,
                ]
            story.append(Table(
                table_rows,
                colWidths=column_widths,
                repeatRows=1 if headers else 0,
                hAlign="LEFT",
                style=TableStyle(table_style),
            ))
            story.append(Spacer(1, 3 * mm))

    for chart in report["charts"]:
        story.append(Paragraph(escape(chart["title"]), section_style))
        chart_image = Image(BytesIO(chart["content"]))
        max_width = document.width
        max_height = 110 * mm
        scale = min(max_width / chart_image.imageWidth, max_height / chart_image.imageHeight, 1)
        chart_image.drawWidth *= scale
        chart_image.drawHeight *= scale
        chart_image.hAlign = "CENTER"
        story.append(chart_image)
        story.append(Spacer(1, 3 * mm))

    story.append(Spacer(1, 5 * mm))
    story.append(Paragraph(
        "Ce document résume les informations extraites du fichier sélectionné. "
        "Vérifiez les résultats avant toute décision opérationnelle.",
        ParagraphStyle(
            "AerialNote",
            parent=body_style,
            fontSize=8,
            textColor=MUTED,
            spaceBefore=4 * mm,
        ),
    ))

    logo_reader = ImageReader(BytesIO(report["logo"]))

    def decorate_page(canvas: Any, doc: Any) -> None:
        canvas.saveState()
        page_width, page_height = A4
        canvas.setFillColor(TEAL)
        canvas.rect(0, page_height - 5 * mm, page_width, 5 * mm, stroke=0, fill=1)
        image_width, image_height = logo_reader.getSize()
        scale = min(48 * mm / image_width, 15 * mm / image_height)
        canvas.drawImage(
            logo_reader,
            18 * mm,
            page_height - 25 * mm,
            width=image_width * scale,
            height=image_height * scale,
            mask="auto",
        )
        canvas.setFillColor(MUTED)
        canvas.setFont("Helvetica-Bold", 8)
        canvas.drawRightString(page_width - 18 * mm, page_height - 17 * mm, "AERIAL LOG  /  RAPPORT")
        canvas.setStrokeColor(PALE)
        canvas.line(18 * mm, 15 * mm, page_width - 18 * mm, 15 * mm)
        canvas.setFont("Helvetica", 8)
        canvas.drawString(18 * mm, 10 * mm, "Traitement du rapport par Aerial Log")
        canvas.drawRightString(page_width - 18 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    document.build(story, onFirstPage=decorate_page, onLaterPages=decorate_page)
    return output.getvalue()


def build_pdf(payload: Any) -> bytes:
    return _render_pdf(_validate_report(payload))


def _send_json(handler: BaseHTTPRequestHandler, status: int, message: str) -> None:
    body = json.dumps({"error": message}, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    handler.wfile.write(body)


def _same_origin(handler: BaseHTTPRequestHandler) -> bool:
    origin = handler.headers.get("Origin")
    host = handler.headers.get("Host")
    if not origin or not host:
        return True
    try:
        origin_host = urlsplit(origin).hostname
        request_host = urlsplit(f"http://{host}").hostname
    except ValueError:
        return False
    return bool(origin_host and request_host and origin_host.casefold() == request_host.casefold())


class handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        body = json.dumps(
            {"error": "Utilisez POST pour générer un rapport PDF."},
            ensure_ascii=False,
        ).encode("utf-8")
        self.send_response(405)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Allow", "POST")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        if self.path.split("?", 1)[0] != "/api/report":
            _send_json(self, 404, "Route de génération PDF introuvable.")
            return
        if not _same_origin(self):
            _send_json(self, 403, "Origine de requête non autorisée.")
            return
        if "application/json" not in self.headers.get("Content-Type", "").lower():
            _send_json(self, 415, "Envoyez les données du rapport au format JSON.")
            return

        try:
            content_length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            _send_json(self, 411, "La taille de la requête est manquante ou invalide.")
            return
        if content_length < 1 or content_length > MAX_REQUEST_BYTES:
            _send_json(self, 413, "Le rapport dépasse la taille autorisée.")
            return

        raw_body = self.rfile.read(content_length)
        if len(raw_body) != content_length:
            _send_json(self, 400, "La requête reçue est incomplète.")
            return
        try:
            payload = json.loads(raw_body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            _send_json(self, 400, "Le contenu JSON du rapport est invalide.")
            return
        try:
            report = _validate_report(payload)
        except ReportInputError as error:
            _send_json(self, 400, str(error))
            return

        pdf = _render_pdf(report)
        safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", report["file_name"]).strip("._")
        if not safe_name:
            safe_name = "aerial-log"
        filename = f"{safe_name}_{report['module']}_rapport.pdf"
        fallback_name = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header(
            "Content-Disposition",
            f'attachment; filename="{fallback_name}"; filename*=UTF-8\'\'{quote(filename)}',
        )
        self.send_header("Content-Length", str(len(pdf)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(pdf)
