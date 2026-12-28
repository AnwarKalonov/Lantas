"""Proposed fixes: build, apply with backup, revert.

A fix is a record with a unified diff and a list of edits against a base file
hash. Applying checks the hash first (so a stale proposal never overwrites newer
edits), writes a backup under ``PULSE_HOME/backups/<run>/<fix>/`` and replaces
the file atomically. Reverting restores the backup only while the file is still
exactly what the apply produced.
"""
from __future__ import annotations

import hashlib
import os
import time
from typing import Any, Dict, List, Optional, Sequence

from . import lint
from .lint import apply_edits, unified_diff
from .util import atomic_write_text, backups_dir, ensure_dir, read_json, atomic_write_json


class FixError(Exception):
    pass


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def _read(path: str) -> str:
    with open(path, "r", encoding="utf-8", errors="replace") as handle:
        return handle.read()


def make_fix_id(parts: Sequence[Any]) -> str:
    digest = hashlib.sha1("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()[:10]
    return f"fix-{digest}"


def build_record(*, file: str, edits: List[Dict[str, Any]], title: str, rationale: str,
                 rule: str, severity: str = "info", source: str = "lint",
                 source_code: Optional[str] = None) -> Dict[str, Any]:
    """Validate edits against the file and return a fix record with a diff."""
    file = os.path.abspath(file)
    current = _read(file) if source_code is None else source_code
    new_text = apply_edits(current, edits)
    if new_text == current:
        raise FixError("the edit does not change the file")
    rel = os.path.basename(file)
    added = removed = 0
    for line in unified_diff(current, new_text).splitlines():
        if line.startswith("+") and not line.startswith("+++"):
            added += 1
        elif line.startswith("-") and not line.startswith("---"):
            removed += 1
    record = {
        "id": make_fix_id([file, rule, [(e["start"], e["end"], e.get("text")) for e in edits]]),
        "source": source, "rule": rule, "severity": severity, "title": title,
        "rationale": rationale, "file": file, "edits": edits,
        "diff": unified_diff(current, new_text, fromfile=f"a/{rel}", tofile=f"b/{rel}"),
        "base_hash": sha256_text(current), "result_hash": sha256_text(new_text),
        "lines_added": added, "lines_removed": removed,
        "status": "proposed", "created": time.time(),
    }
    return record


def lint_fix_records(path: str) -> List[Dict[str, Any]]:
    """Fix records for every fixable lint finding in one file."""
    path = os.path.abspath(path)
    try:
        source = _read(path)
    except OSError:
        return []
    records: List[Dict[str, Any]] = []
    for finding in lint.lint_source(source, path):
        if not finding.fixable:
            continue
        try:
            record = build_record(file=path, edits=finding.fix["edits"], title=finding.fix.get("title") or finding.rule,
                                  rationale=finding.message + (" " + finding.why if finding.why else ""),
                                  rule=finding.rule, severity=finding.severity, source="lint",
                                  source_code=source)
        except (FixError, ValueError):
            continue
        record["line"] = finding.line
        records.append(record)
    return records


# ----------------------------------------------------------------------------- run-level store


def fixes_path(run_dir: str) -> str:
    return os.path.join(run_dir, "fixes.json")


def load_records(run_dir: Optional[str]) -> List[Dict[str, Any]]:
    if not run_dir:
        return []
    data = read_json(fixes_path(run_dir), [])
    return data if isinstance(data, list) else []


def save_records(run_dir: str, records: List[Dict[str, Any]]) -> None:
    if not run_dir:
        return
    atomic_write_json(fixes_path(run_dir), records)


def sync_lint_fixes(run_dir: Optional[str], script: Optional[str]) -> List[Dict[str, Any]]:
    """Merge fresh lint fixes for the run's script into the stored list.

    Applied/reverted records keep their state; proposed lint records that no
    longer match the file are dropped.
    """
    if not run_dir:
        return []
    records = load_records(run_dir)
    by_id = {r["id"]: r for r in records}
    fresh = lint_fix_records(script) if script and os.path.isfile(script) else []
    fresh_ids = {r["id"] for r in fresh}
    kept: List[Dict[str, Any]] = []
    for rec in records:
        if rec.get("source") != "lint":
            kept.append(rec)
        elif rec.get("status") == "applied" or rec["id"] in fresh_ids:
            # keep applied fixes and lint fixes that still apply to the current file
            kept.append(rec)
        # proposed lint fixes whose finding is gone are dropped
    kept_ids = {r["id"] for r in kept}
    for rec in fresh:
        existing = by_id.get(rec["id"])
        if existing is not None and existing.get("status") == "applied":
            continue
        if existing is not None and existing.get("status") != "reverted":
            for key in ("diff", "rationale", "title", "severity", "line", "base_hash", "edits"):
                existing[key] = rec[key]
            continue
        if existing is not None:      # reverted earlier: offer it again as a fresh proposal
            kept = [r for r in kept if r["id"] != rec["id"]]
            kept_ids.discard(rec["id"])
        if rec["id"] not in kept_ids:
            kept.append(rec)
            kept_ids.add(rec["id"])
    kept.sort(key=lambda r: (0 if r.get("source") == "lint" else 1, -float(r.get("created") or 0)))
    save_records(run_dir, kept)
    return kept


def add_record(run_dir: str, record: Dict[str, Any]) -> Dict[str, Any]:
    records = load_records(run_dir)
    for existing in records:
        if existing["id"] == record["id"]:
            if existing.get("status") == "applied":
                return existing
            records.remove(existing)
            break
    records.append(record)
    save_records(run_dir, records)
    return record


def _backup_path(run_dir: Optional[str], record: Dict[str, Any]) -> str:
    scope = os.path.basename(run_dir) if run_dir else "standalone"
    folder = os.path.join(backups_dir(), scope, record["id"])
    ensure_dir(folder)
    return os.path.join(folder, os.path.basename(record["file"]))


def apply_record(record: Dict[str, Any], run_dir: Optional[str] = None) -> Dict[str, Any]:
    """Apply one fix record. Raises FixError when the file changed since proposal."""
    if record.get("status") == "applied":
        return record
    path = record["file"]
    try:
        current = _read(path)
    except OSError as exc:
        raise FixError(f"cannot read {path}: {exc}")
    if sha256_text(current) != record.get("base_hash"):
        raise FixError("the file changed since this fix was proposed; re-run the analysis to get a fresh patch")
    try:
        new_text = apply_edits(current, record["edits"])
    except ValueError as exc:
        raise FixError(f"the edit no longer applies: {exc}")
    backup = _backup_path(run_dir, record)
    if not os.path.isfile(backup):
        atomic_write_text(backup, current)
    atomic_write_text(path, new_text)
    record["status"] = "applied"
    record["applied_at"] = time.time()
    record["backup"] = backup
    record["result_hash"] = sha256_text(new_text)
    if run_dir:
        records = load_records(run_dir)
        for index, existing in enumerate(records):
            if existing["id"] == record["id"]:
                records[index] = record
                break
        else:
            records.append(record)
        save_records(run_dir, records)
    return record


def revert_record(record: Dict[str, Any], run_dir: Optional[str] = None) -> Dict[str, Any]:
    if record.get("status") != "applied":
        raise FixError("this fix is not applied")
    backup = record.get("backup")
    if not backup or not os.path.isfile(backup):
        raise FixError("the backup for this fix is missing; cannot revert automatically")
    try:
        current = _read(record["file"])
    except OSError as exc:
        raise FixError(f"cannot read {record['file']}: {exc}")
    if record.get("result_hash") and sha256_text(current) != record["result_hash"]:
        raise FixError("the file was edited after this fix was applied; restore it from "
                       f"{backup} manually to avoid losing those edits")
    atomic_write_text(record["file"], _read(backup))
    record["status"] = "reverted"
    record["reverted_at"] = time.time()
    if run_dir:
        records = load_records(run_dir)
        for index, existing in enumerate(records):
            if existing["id"] == record["id"]:
                records[index] = record
                break
        save_records(run_dir, records)
    return record


def find_record(records: Sequence[Dict[str, Any]], fix_id: str) -> Optional[Dict[str, Any]]:
    for record in records:
        if record.get("id") == fix_id:
            return record
    return None
