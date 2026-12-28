"""Dependency-free PDF report export for a Lantas run.

Pulse 2.0 exported labelled tensor heatmaps with matplotlib + fpdf.  Lantas
ships no required dependencies, so this module writes a small, valid PDF 1.4
directly: only the standard library, the PDF core fonts (Times, Helvetica,
Courier) and no compression.

Public API (wired into the CLI by ``pulse/cli.py``)::

    render_pdf(analysis) -> bytes
        ``analysis`` may be a ``SessionAnalysis``, a snapshot dict, or a run
        reference/path.  Returns the complete PDF document.
    write_pdf(analysis_or_run_ref, out_path) -> str
        Writes the PDF and returns the absolute path written.
    cli_pdf(args) -> int
        Entry point for ``pulse report --pdf [run] [--out FILE]``; also accepts
        ``pulse pdf [run] [--out FILE]`` semantics:
            [run] [--out FILE] [--run REF] [--json]

The document is drawn on Lantas paper (#f8f2e6) with ink text and the brand
green/terracotta for the two chart lines.  It contains the run header, the
verdict, a key-figures table, the findings table (wrapped, paginated), and a
vector line chart of the main loss (and validation loss when present).
Multi-page with page numbers on every page.
"""
from __future__ import annotations

import datetime as _dt
import math
import os
import sys
import textwrap
from typing import Any, Dict, List, Optional, Sequence, Tuple

# Page geometry (A4 portrait, points).
PAGE_W = 595.28
PAGE_H = 841.89
MARGIN_X = 48.0
TOP_Y = PAGE_H - 56.0
BOTTOM_Y = 52.0

# Lantas palette (RGB 0..1): paper #f8f2e6, ink #1d2a23, green #2c6a4e, terra #b7583a.
PAPER = (0.973, 0.949, 0.902)
CARD = (1.0, 0.992, 0.973)
INK = (0.114, 0.165, 0.137)
INK_2 = (0.306, 0.357, 0.325)
INK_3 = (0.431, 0.478, 0.447)
RULE = (0.84, 0.82, 0.77)
GREEN = (0.173, 0.416, 0.306)
GREEN_SOFT = (0.78, 0.86, 0.80)
TERRA = (0.718, 0.345, 0.227)
CRITICAL = (0.64, 0.16, 0.18)
WARNING = (0.67, 0.41, 0.06)
INFO_COLOR = (0.20, 0.35, 0.50)
OK_COLOR = (0.173, 0.416, 0.306)

# Core font names and width factors (fraction of font size per character).
FONTS = {
    "F1": ("Helvetica", 0.54),
    "F2": ("Helvetica-Bold", 0.56),
    "F3": ("Courier", 0.60),
    "F4": ("Courier-Bold", 0.60),
    "F5": ("Times-Bold", 0.50),
}

_UNICODE_MAP = {
    "\u2014": "-", "\u2013": "-", "\u2212": "-", "\u2018": "'", "\u2019": "'",
    "\u201c": '"', "\u201d": '"', "\u2026": "...", "\u00a0": " ", "\u2022": "-",
    "\u2192": "->", "\u2190": "<-", "\u2713": "ok", "\u2715": "x", "\u2717": "x",
    "\u00d7": "x", "\u2248": "~", "\u2264": "<=", "\u2265": ">=", "\u00b7": "-",
}


def _num(value: Any, digits: int = 4) -> str:
    if isinstance(value, bool) or value is None:
        return str(value)
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    if not math.isfinite(number):
        return "nan" if number != number else ("inf" if number > 0 else "-inf")
    magnitude = abs(number)
    if magnitude != 0 and (magnitude >= 1e6 or magnitude < 1e-3):
        return ("%." + str(max(1, digits - 1)) + "g") % number
    text = ("%." + str(digits) + "f") % number
    text = text.rstrip("0").rstrip(".")
    return text if text not in ("", "-0") else "0"


def _duration(seconds: Any) -> str:
    try:
        total = float(seconds or 0.0)
    except (TypeError, ValueError):
        total = 0.0
    if total < 0:
        total = 0.0
    if total < 60:
        return "%.1f s" % total
    minutes, rest = divmod(int(round(total)), 60)
    if minutes < 60:
        return "%d min %d s" % (minutes, rest)
    hours, minutes = divmod(minutes, 60)
    return "%d h %d min" % (hours, minutes)


# ----------------------------------------------------------------------------- text encoding


def _escape(text: Any) -> bytes:
    """Encode text for a PDF string literal: WinAnsi-ish, escapes and octal."""
    raw = str(text if text is not None else "")
    out: List[str] = []
    chars: List[str] = []
    for ch in raw:
        if ch in "\r\n\t":
            chars.append(" ")
            continue
        mapped = _UNICODE_MAP.get(ch)
        if mapped is not None:
            chars.extend(mapped)
        else:
            chars.append(ch)
    for ch in chars:
        if ch in "\\()":
            out.append("\\" + ch)
            continue
        code = ord(ch)
        if 32 <= code < 127:
            out.append(ch)
            continue
        try:
            data = ch.encode("cp1252")
        except UnicodeEncodeError:
            out.append("?")
            continue
        for byte in data:
            if byte < 128 and chr(byte) not in "\\()":
                out.append(chr(byte))
            else:
                out.append("\\%03o" % byte)
    return "".join(out).encode("latin-1", "replace")


def _char_width(size: float, font: str) -> float:
    return size * FONTS.get(font, FONTS["F1"])[1]


def _text_width(text: str, size: float, font: str = "F1") -> float:
    return len(str(text)) * _char_width(size, font)


def _wrap(text: Any, width: float, size: float, font: str = "F1", max_lines: Optional[int] = None) -> List[str]:
    """Wrap text into lines that fit ``width`` points at ``size`` in ``font``."""
    unit = max(1.0, _char_width(size, font))
    columns = max(8, int(width / unit))
    raw = str(text if text is not None else "")
    lines: List[str] = []
    for paragraph in raw.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if not paragraph:
            lines.append("")
            continue
        chunks = textwrap.wrap(paragraph, width=columns, break_long_words=True,
                               break_on_hyphens=False, replace_whitespace=False,
                               drop_whitespace=True) or [""]
        lines.extend(chunks)
    if max_lines is not None and len(lines) > max_lines:
        shown = lines[:max_lines]
        shown[-1] = shown[-1][: max(0, columns - 3)].rstrip() + "..."
        return shown
    return lines


# ----------------------------------------------------------------------------- page builder


class _Document:
    """Accumulates page content streams and serialises a PDF."""

    def __init__(self, footer_left: str = "Lantas") -> None:
        self.pages: List[bytearray] = []
        self.current: bytearray = bytearray()
        self.y: float = TOP_Y
        self.footer_left = footer_left
        self.run_id = ""
        self._started_page = False

    # ---- page control

    def _background(self, stream: bytearray) -> None:
        stream.extend(b"%.3f %.3f %.3f rg 0 0 %.2f %.2f re f\n" % (PAPER[0], PAPER[1], PAPER[2], PAGE_W, PAGE_H))

    def new_page(self) -> None:
        if self._started_page:
            self.pages.append(self.current)
        self.current = bytearray()
        self._background(self.current)
        self.y = TOP_Y
        self._started_page = True
        if len(self.pages) >= 1:
            # continuation header on later pages
            self.text(MARGIN_X, self.y, "Lantas  /  run report (continued)", "F3", 8.0, INK_3)
            self.y -= 18.0

    def ensure(self, height: float) -> bool:
        """Start a new page when ``height`` does not fit; returns True if it did."""
        if self.y - height < BOTTOM_Y:
            self.new_page()
            return True
        return False

    # ---- primitives

    def text(self, x: float, y: float, content: Any, font: str = "F1", size: float = 10.0,
             color: Tuple[float, float, float] = INK) -> None:
        self.current.extend(
            b"BT /" + font.encode("ascii") + b" %.2f Tf %.3f %.3f %.3f rg 1 0 0 1 %.2f %.2f Tm ("
            % (size, color[0], color[1], color[2], x, y) + _escape(content) + b") Tj ET\n")

    def text_right(self, right_x: float, y: float, content: Any, font: str = "F1", size: float = 10.0,
                   color: Tuple[float, float, float] = INK) -> None:
        text = str(content)
        x = right_x - _text_width(text, size, font)
        self.text(x, y, text, font, size, color)

    def line(self, x1: float, y1: float, x2: float, y2: float, color: Tuple[float, float, float] = RULE,
             width: float = 0.6) -> None:
        self.current.extend(
            b"%.3f %.3f %.3f RG %.2f w %.2f %.2f m %.2f %.2f l S\n"
            % (color[0], color[1], color[2], width, x1, y1, x2, y2))

    def rect(self, x: float, y: float, w: float, h: float, fill: Tuple[float, float, float]) -> None:
        self.current.extend(
            b"%.3f %.3f %.3f rg %.2f %.2f %.2f %.2f re f\n" % (fill[0], fill[1], fill[2], x, y, w, h))

    def polyline(self, points: Sequence[Tuple[float, float]], color: Tuple[float, float, float],
                 width: float = 1.4) -> None:
        if len(points) < 2:
            return
        parts = [b"%.3f %.3f %.3f RG %.2f w 1 J 1 j\n" % (color[0], color[1], color[2], width)]
        for index, (x, y) in enumerate(points):
            parts.append(("%.2f %.2f %s\n" % (x, y, "m" if index == 0 else "l")).encode("ascii"))
        parts.append(b"S\n")
        self.current.extend(b"".join(parts))

    # ---- higher-level blocks

    def paragraph(self, content: Any, x: float, width: float, size: float = 9.5, font: str = "F1",
                  color: Tuple[float, float, float] = INK_2, leading: float = 1.42,
                  max_lines: Optional[int] = None) -> None:
        step = size * leading
        lines = _wrap(content, width, size, font, max_lines=max_lines)
        for line in lines:
            if self.ensure(step):
                pass
            if line:
                self.text(x, self.y, line, font, size, color)
            self.y -= step

    def finish(self) -> bytes:
        if self._started_page:
            self.pages.append(self.current)
        if not self.pages:
            self._background(self.current)
            self._started_page = True
            self.pages.append(self.current)
        total = len(self.pages)
        stamp = _dt.datetime.now().strftime("%Y-%m-%d %H:%M")
        for number, stream in enumerate(self.pages, start=1):
            # footer rule + labels
            stream.extend(b"%.3f %.3f %.3f RG 0.5 w %.2f 40.00 m %.2f 40.00 l S\n"
                          % (RULE[0], RULE[1], RULE[2], MARGIN_X, PAGE_W - MARGIN_X))
            footer_left = ("%s  /  %s  /  %s" % (self.footer_left, self.run_id, stamp)).strip()
            self._append_raw_text(stream, MARGIN_X, 27.0, footer_left, "F3", 7.5, INK_3)
            self._append_raw_text_right(stream, PAGE_W - MARGIN_X, 27.0,
                                        "Page %d of %d" % (number, total), "F3", 7.5, INK_3)
        return self._serialise()

    def _append_raw_text(self, stream: bytearray, x: float, y: float, content: str, font: str,
                         size: float, color: Tuple[float, float, float]) -> None:
        stream.extend(b"BT /" + font.encode("ascii") + b" %.2f Tf %.3f %.3f %.3f rg 1 0 0 1 %.2f %.2f Tm ("
                      % (size, color[0], color[1], color[2], x, y) + _escape(content) + b") Tj ET\n")

    def _append_raw_text_right(self, stream: bytearray, right_x: float, y: float, content: str,
                               font: str, size: float, color: Tuple[float, float, float]) -> None:
        x = right_x - _text_width(content, size, font)
        self._append_raw_text(stream, x, y, content, font, size, color)

    # ---- serialisation

    def _serialise(self) -> bytes:
        objects: List[bytes] = [b"", b""]  # id 1 catalog (filled), id 2 pages (filled)

        def add(body: bytes) -> int:
            objects.append(body)
            return len(objects)

        font_ids: Dict[str, int] = {}
        for key, (base, _factor) in FONTS.items():
            font_ids[key] = add(
                ("<< /Type /Font /Subtype /Type1 /BaseFont /%s /Encoding /WinAnsiEncoding >>" % base).encode("ascii"))

        page_ids: List[int] = []
        for stream in self.pages:
            content_id = add(b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n"
                             + bytes(stream) + b"endstream")
            resources = "<< /Font << " + " ".join("/%s %d 0 R" % (k, v) for k, v in sorted(font_ids.items())) + " >> >>"
            page_id = add(("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources %s /Contents %d 0 R >>"
                           % (PAGE_W, PAGE_H, resources, content_id)).encode("ascii"))
            page_ids.append(page_id)
        objects[1] = ("<< /Type /Pages /Kids [%s] /Count %d >>"
                      % (" ".join("%d 0 R" % pid for pid in page_ids), len(page_ids))).encode("ascii")
        objects[0] = b"<< /Type /Catalog /Pages 2 0 R >>"

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: List[int] = []
        for number, body in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(("%d 0 obj\n" % number).encode("ascii"))
            out.extend(body)
            out.extend(b"\nendobj\n")
        xref_at = len(out)
        out.extend(("xref\n0 %d\n" % (len(objects) + 1)).encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for offset in offsets:
            out.extend(("%010d 00000 n \n" % offset).encode("ascii"))
        out.extend(("trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"
                    % (len(objects) + 1, xref_at)).encode("ascii"))
        return bytes(out)


# ----------------------------------------------------------------------------- run report drawing


def _snapshot(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        from .analysis import SessionAnalysis
        from .stream import find_run
        directory = find_run(value) or (os.path.abspath(value) if os.path.isdir(value) else None)
        if not directory or not os.path.isfile(os.path.join(directory, "session.json")):
            raise FileNotFoundError("no run matches %r" % value)
        analysis = SessionAnalysis(directory)
        analysis.finalize()
        return analysis.snapshot()
    if hasattr(value, "snapshot") and callable(value.snapshot):
        try:
            value.finalize()
        except Exception:
            pass
        return value.snapshot()
    raise TypeError("render_pdf needs a SessionAnalysis, a snapshot dict or a run reference")


def _series_info(snap: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    series = snap.get("series") or {}
    return series if isinstance(series, dict) else {}


def _pick_chart_series(snap: Dict[str, Any]) -> Tuple[Optional[str], Optional[str]]:
    series = _series_info(snap)

    def rank(name: str) -> Tuple[int, str]:
        low = name.lower()
        is_val = bool((series[name] or {}).get("role", {}).get("validation"))
        if is_val:
            return (9, low)
        if low in ("loss", "train_loss", "training_loss"):
            return (0, low)
        role = (series[name] or {}).get("role", {})
        if role.get("loss"):
            return (1, low)
        return (5, low)

    loss_names = [n for n in series if (series[n] or {}).get("role", {}).get("loss")]
    if not loss_names:
        loss_names = list(series)
    if not loss_names:
        return None, None
    loss_names.sort(key=rank)
    main = loss_names[0]
    main_low = main.lower()
    val: Optional[str] = None
    for name in sorted(series):
        low = name.lower()
        role = (series[name] or {}).get("role", {})
        if name == main or not role.get("validation"):
            continue
        if main_low.replace("train_", "").replace("training_", "") in low.replace("val_", "").replace("validation_", "") or "loss" in low:
            val = name
            break
    return main, val


def _points(series_entry: Dict[str, Any]) -> List[Tuple[float, float]]:
    points = series_entry.get("points") or []
    out: List[Tuple[float, float]] = []
    for index, item in enumerate(points):
        try:
            x, y = float(item[0]), float(item[1])
        except (TypeError, ValueError, IndexError):
            try:
                x, y = float(index), float(item)
            except (TypeError, ValueError):
                continue
        if math.isfinite(x) and math.isfinite(y):
            out.append((x, y))
    return out


def _draw_chart(doc: _Document, snap: Dict[str, Any]) -> None:
    main, val = _pick_chart_series(snap)
    if main is None:
        return
    series = _series_info(snap)
    main_points = _points(series.get(main) or {})
    val_points = _points(series.get(val) or {}) if val else []
    usable_main = [p for p in main_points]
    all_pts = usable_main + val_points
    if len(usable_main) < 2:
        doc.ensure(40)
        doc.paragraph("Not enough readings yet to draw a chart of %s." % main, MARGIN_X, PAGE_W - 2 * MARGIN_X,
                      size=9, color=INK_3)
        return
    doc.ensure(236)
    doc.y -= 2
    doc.text(MARGIN_X, doc.y, "%s over training" % main, "F2", 11.0, INK)
    legend = [("train", main, GREEN)]
    if val and val_points:
        legend.append(("validation", val, TERRA))
    lx = PAGE_W - MARGIN_X
    for _tag, name, color in reversed(legend):
        label = name
        lx -= _text_width(label, 8.0, "F3") + 20
        doc.text(lx, doc.y, label, "F3", 8.0, INK_2)
        doc.line(lx - 14, doc.y + 3, lx - 4, doc.y + 3, color, 1.6)
    doc.y -= 12

    left, right = MARGIN_X + 40.0, PAGE_W - MARGIN_X - 8.0
    bottom, top = doc.y - 170.0, doc.y
    # card background
    doc.rect(MARGIN_X, bottom - 18.0, PAGE_W - 2 * MARGIN_X, top - bottom + 30.0, CARD)
    doc.line(MARGIN_X, bottom, right, bottom, RULE, 0.6)
    doc.line(left, bottom, left, top, RULE, 0.6)

    xs = [p[0] for p in all_pts]
    ys = [p[1] for p in all_pts]
    x_min, x_max = min(xs), max(xs)
    if x_max <= x_min:
        x_max = x_min + 1.0
    finite_ys = [y for y in ys if math.isfinite(y)]
    y_min, y_max = min(finite_ys), max(finite_ys)
    use_log = y_min > 0 and (y_max / y_min) > 30.0
    if use_log:
        y_lo, y_hi = math.log10(y_min), math.log10(y_max)
    else:
        y_lo, y_hi = y_min, y_max
    if y_hi - y_lo < 1e-12:
        y_lo -= 0.5
        y_hi += 0.5

    def px(x: float) -> float:
        return left + (x - x_min) / (x_max - x_min) * (right - left)

    def py(y: float) -> float:
        value = math.log10(y) if use_log else y
        return bottom + (value - y_lo) / (y_hi - y_lo) * (top - bottom)

    # horizontal grid lines + y labels (min, mid, max)
    for step in range(3):
        frac = step / 2.0
        gy = bottom + frac * (top - bottom)
        doc.line(left, gy, right, gy, RULE, 0.4)
        value = (10 ** (y_lo + frac * (y_hi - y_lo))) if use_log else (y_lo + frac * (y_hi - y_lo))
        doc.text_right(left - 5.0, gy - 2.5, _num(value), "F3", 7.0, INK_3)
    # x labels
    doc.text(left, bottom - 11.0, _num(x_min), "F3", 7.0, INK_3)
    doc.text_right(right, bottom - 11.0, _num(x_max), "F3", 7.0, INK_3)
    if use_log:
        doc.text_right(left - 5.0, top + 4.0, "log", "F3", 6.5, INK_3)

    # Split into continuous segments so NaN gaps are not bridged.
    def draw_segments(points: Sequence[Tuple[float, float]], color: Tuple[float, float, float], width: float) -> None:
        segment: List[Tuple[float, float]] = []
        for x, y in points:
            if not (math.isfinite(x) and math.isfinite(y)):
                if len(segment) >= 2:
                    doc.polyline(segment, color, width)
                segment = []
                continue
            if use_log and y <= 0:
                if len(segment) >= 2:
                    doc.polyline(segment, color, width)
                segment = []
                continue
            segment.append((px(x), py(y)))
        if len(segment) >= 2:
            doc.polyline(segment, color, width)

    if val_points:
        draw_segments(val_points, TERRA, 1.1)
    draw_segments(usable_main, GREEN, 1.6)
    doc.y = bottom - 26.0


def _draw_header(doc: _Document, snap: Dict[str, Any]) -> None:
    doc.text(MARGIN_X, doc.y, "Lantas", "F5", 15.0, INK)
    doc.text_right(PAGE_W - MARGIN_X, doc.y + 1.0, "RUN REPORT", "F3", 7.5, INK_3)
    doc.y -= 10.0
    doc.line(MARGIN_X, doc.y, PAGE_W - MARGIN_X, doc.y, RULE, 0.6)
    doc.y -= 26.0

    script = snap.get("script") or snap.get("script_name") or "run"
    title = os.path.basename(str(script)) or str(snap.get("id") or "run")
    doc.paragraph(title, MARGIN_X, PAGE_W - 2 * MARGIN_X, size=21.0, font="F5", color=INK, leading=1.15)
    doc.y -= 2.0
    meta = "%s  |  %s  |  %s  |  step %s" % (
        snap.get("id") or "-", str(snap.get("status") or "-"), _duration(snap.get("duration")),
        _num(snap.get("step") or 0, 0))
    doc.paragraph(meta, MARGIN_X, PAGE_W - 2 * MARGIN_X, size=8.5, font="F3", color=INK_3, leading=1.5)
    full_script = snap.get("script")
    if full_script:
        doc.paragraph(str(full_script), MARGIN_X, PAGE_W - 2 * MARGIN_X, size=8.0, font="F3", color=INK_3,
                      leading=1.5, max_lines=2)
    doc.y -= 10.0


def _draw_verdict(doc: _Document, snap: Dict[str, Any]) -> None:
    verdict = snap.get("verdict") or {}
    level = str(verdict.get("level") or "info")
    color = {"ok": OK_COLOR, "info": INFO_COLOR, "warning": WARNING, "critical": CRITICAL,
             "crashed": CRITICAL}.get(level, INK_2)
    title = str(verdict.get("title") or "Run summary")
    detail = str(verdict.get("detail") or "")
    detail_lines = _wrap(detail, PAGE_W - 2 * MARGIN_X - 22.0, 9.0, "F1", max_lines=6) if detail else []
    height = 16.0 + 12.0 + 12.0 * len(detail_lines) + 8.0
    doc.ensure(height + 4.0)
    top = doc.y
    doc.rect(MARGIN_X, top - height + 6.0, 3.0, height - 6.0, color)
    doc.text(MARGIN_X + 14.0, top - 4.0, title, "F2", 12.0, color)
    line_y = top - 18.0
    for line in detail_lines:
        doc.text(MARGIN_X + 14.0, line_y, line, "F1", 9.0, INK_2)
        line_y -= 12.0
    doc.y = top - height - 6.0


def _draw_figures(doc: _Document, snap: Dict[str, Any]) -> None:
    series = _series_info(snap)
    doc.y -= 2.0
    doc.ensure(50)
    doc.text(MARGIN_X, doc.y, "Key figures", "F2", 11.0, INK)
    doc.y -= 16.0
    if not series:
        doc.paragraph("No scalar series were recorded in this run.", MARGIN_X, PAGE_W - 2 * MARGIN_X,
                      size=9.0, color=INK_3)
        doc.y -= 8.0
        return
    right = PAGE_W - MARGIN_X
    columns = [(MARGIN_X, 150.0, "series", "left"), (MARGIN_X + 176.0, 70.0, "first", "right"),
               (MARGIN_X + 258.0, 70.0, "last", "right"), (MARGIN_X + 340.0, 70.0, "min", "right"),
               (MARGIN_X + 422.0, 70.0, "max", "right"), (right, 44.0, "n", "right")]
    doc.ensure(20)
    for x, _w, label, align in columns:
        if align == "right":
            doc.text_right(x, doc.y, label, "F3", 7.5, INK_3)
        else:
            doc.text(x, doc.y, label, "F3", 7.5, INK_3)
    doc.y -= 6.0
    doc.line(MARGIN_X, doc.y, right, doc.y, RULE, 0.6)
    doc.y -= 13.0

    names = list(series.keys())
    preferred = sorted(names, key=lambda n: (
        0 if (series[n] or {}).get("role", {}).get("loss") else
        1 if (series[n] or {}).get("role", {}).get("metric") else 2, n.lower()))
    for name in preferred[:14]:
        entry = series.get(name) or {}
        if doc.y - 13.0 < BOTTOM_Y:
            doc.new_page()
            doc.line(MARGIN_X, doc.y + 10.0, right, doc.y + 10.0, RULE, 0.6)
        doc.text(MARGIN_X, doc.y, _wrap(name, 150.0, 8.5, "F3", max_lines=1)[0], "F3", 8.5, INK)
        for x, _w, key, _align in columns[1:]:
            doc.text_right(x, doc.y, _num(entry.get(key), 4), "F3", 8.5, INK_2)
        doc.y -= 13.5
    if len(preferred) > 14:
        doc.paragraph("... and %d more series" % (len(preferred) - 14), MARGIN_X, PAGE_W - 2 * MARGIN_X,
                      size=8.5, font="F3", color=INK_3)
    doc.y -= 8.0


_SEV_COLORS = {"critical": CRITICAL, "warning": WARNING, "info": INFO_COLOR}


def _draw_findings(doc: _Document, snap: Dict[str, Any]) -> None:
    findings = snap.get("findings") or []
    doc.ensure(46)
    doc.y -= 2.0
    doc.text(MARGIN_X, doc.y, "Findings (%d)" % len(findings), "F2", 11.0, INK)
    doc.y -= 16.0
    if not findings:
        doc.rect(MARGIN_X, doc.y - 24.0, PAGE_W - 2 * MARGIN_X, 32.0, CARD)
        doc.text(MARGIN_X + 12.0, doc.y - 4.0, "No findings. The run looks healthy.", "F1", 10.0, OK_COLOR)
        doc.y -= 44.0
        return

    right = PAGE_W - MARGIN_X
    col_sev, col_check, col_var, col_msg = MARGIN_X, MARGIN_X + 62.0, MARGIN_X + 164.0, MARGIN_X + 268.0
    width_msg = right - col_msg

    def header_row() -> None:
        doc.ensure(24)
        doc.text(col_sev, doc.y, "severity", "F3", 7.5, INK_3)
        doc.text(col_check, doc.y, "check", "F3", 7.5, INK_3)
        doc.text(col_var, doc.y, "variable", "F3", 7.5, INK_3)
        doc.text(col_msg, doc.y, "message", "F3", 7.5, INK_3)
        doc.y -= 6.0
        doc.line(MARGIN_X, doc.y, right, doc.y, RULE, 0.6)
        doc.y -= 12.0

    header_row()
    for index, finding in enumerate(findings):
        if not isinstance(finding, dict):
            continue
        severity = str(finding.get("severity") or "info").lower()
        color = _SEV_COLORS.get(severity, INK_2)
        check = str(finding.get("check") or "")
        variable = str(finding.get("variable") or "")
        message = str(finding.get("message") or "")
        step = finding.get("step")
        if step is not None:
            message = "step %s: %s" % (_num(step, 0), message)
        msg_lines = _wrap(message, width_msg, 8.5, "F3")
        check_lines = _wrap(check, 94.0, 8.0, "F3", max_lines=2)
        var_lines = _wrap(variable, 96.0, 8.0, "F3", max_lines=2)
        row_lines = max(len(msg_lines), len(check_lines), len(var_lines), 1)
        needed = row_lines * 11.0 + 8.0
        if doc.y - needed < BOTTOM_Y:
            doc.new_page()
            header_row()
        # Draw the first line with severity/check/variable, continuation lines only for message.
        for line_index in range(row_lines):
            if doc.y - 11.0 < BOTTOM_Y:
                doc.new_page()
                header_row()
            y = doc.y
            if line_index == 0:
                doc.text(col_sev, y, severity, "F2", 8.0, color)
            if line_index < len(check_lines):
                doc.text(col_check, y, check_lines[line_index], "F3", 8.0, INK)
            if line_index < len(var_lines):
                doc.text(col_var, y, var_lines[line_index], "F3", 8.0, INK_2)
            if line_index < len(msg_lines):
                doc.text(col_msg, y, msg_lines[line_index], "F3", 8.5, INK)
            doc.y -= 11.0
        doc.y -= 4.0
        if index < len(findings) - 1:
            doc.line(MARGIN_X, doc.y + 7.0, right, doc.y + 7.0, (0.91, 0.89, 0.85), 0.4)
            doc.y -= 1.0
    doc.y -= 12.0


def _build(snap: Dict[str, Any]) -> bytes:
    doc = _Document(footer_left="Lantas")
    doc.run_id = str(snap.get("id") or "")
    doc.new_page()
    _draw_header(doc, snap)
    _draw_verdict(doc, snap)
    _draw_figures(doc, snap)
    _draw_findings(doc, snap)
    _draw_chart(doc, snap)
    return doc.finish()


# ----------------------------------------------------------------------------- public API


def render_pdf(analysis: Any) -> bytes:
    """Render a run report as PDF bytes.

    ``analysis`` may be a ``SessionAnalysis``, a snapshot dict, or a run
    reference / directory path.
    """
    snap = _snapshot(analysis)
    if not isinstance(snap, dict):
        raise TypeError("render_pdf could not obtain a snapshot")
    return _build(snap)


def write_pdf(analysis_or_run_ref: Any, out_path: str) -> str:
    """Write the PDF report for a run to ``out_path``. Returns the absolute path."""
    pdf = render_pdf(analysis_or_run_ref)
    out_path = os.path.abspath(os.path.expanduser(str(out_path)))
    parent = os.path.dirname(out_path)
    if parent:
        try:
            os.makedirs(parent, exist_ok=True)
        except OSError:
            pass
    with open(out_path, "wb") as handle:
        handle.write(pdf)
    return out_path


_PDF_USAGE = ("usage: pulse report --pdf [run] [--out FILE]\n"
              "       pulse pdf [run] [--out FILE]\n"
              "Writes a PDF report of the run (default: latest).")


def cli_pdf(args: Sequence[str]) -> int:
    """Entry point for PDF export from the command line."""
    out: Optional[str] = None
    run: Optional[str] = None
    as_json = False
    positionals: List[str] = []
    tokens = list(args)
    index = 0
    while index < len(tokens):
        token = tokens[index]
        if token in ("-h", "--help"):
            sys.stdout.write(_PDF_USAGE + "\n")
            return 0
        if token in ("--out", "-o"):
            if index + 1 >= len(tokens):
                sys.stderr.write("pulse report: --out needs a file name\n")
                return 1
            index += 1
            out = tokens[index]
        elif token.startswith("--out="):
            out = token.split("=", 1)[1]
        elif token in ("--run", "-r"):
            if index + 1 >= len(tokens):
                sys.stderr.write("pulse report: --run needs a run reference\n")
                return 1
            index += 1
            run = tokens[index]
        elif token.startswith("--run="):
            run = token.split("=", 1)[1]
        elif token == "--json":
            as_json = True
        elif token == "--pdf":
            pass
        elif token.startswith("-") and len(token) > 1 and not os.path.exists(token):
            sys.stderr.write("pulse report: unknown option %s\n" % token)
            return 1
        else:
            positionals.append(token)
        index += 1
    if run is None and positionals:
        if positionals[0].lower().endswith(".pdf"):
            out = out or positionals.pop(0)
        else:
            run = positionals.pop(0)
    if positionals and out is None:
        out = positionals.pop(0)
    if positionals:
        sys.stderr.write("pulse report: unexpected argument %r\n" % positionals[0])
        return 1
    ref = run or "latest"
    from .stream import find_run
    directory = find_run(ref)
    if not directory:
        sys.stderr.write("pulse report: no run matches %r. Start one with: pulse run <script.py>\n" % ref)
        return 1
    if not out:
        out = os.path.join(os.getcwd(), "%s.pdf" % os.path.basename(directory))
    try:
        written = write_pdf(directory, out)
    except Exception as exc:
        sys.stderr.write("pulse report: cannot write PDF: %s\n" % exc)
        return 1
    if as_json:
        import json
        sys.stdout.write(json.dumps({"pdf": written, "run": os.path.basename(directory)}, indent=2) + "\n")
    else:
        sys.stdout.write("wrote %s\n" % written)
    return 0


__all__ = ["render_pdf", "write_pdf", "cli_pdf"]
