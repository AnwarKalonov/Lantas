"""Terminal AI code editing: ``pulse code --prompt "..." <files> [--apply] [--yes]``.

Pulse 2.0 let the user describe a change in words and had the agent edit the
file.  Pulse 3 / Lantas keeps that workflow, local and reviewable:

* :func:`propose_from_prompt` sends the requested change and the current source
  of each named file to the configured chat model and asks for the *complete*
  new source of every file it changes.  The new source is validated locally,
  the unified diff is computed locally, and nothing is written.
* :func:`apply_proposal` writes the new source with a backup under
  ``PULSE_HOME/backups/prompt/<proposal-id>/`` (atomic replace, refuses stale
  proposals whose base file changed).
* :func:`revert` restores one backup.
* :func:`cli_prompt` is the command entry point; the CLI wires
  ``pulse code --prompt ...`` to it.

Only the files the user named can be edited: a model that proposes another
path, a path outside the given list, or a file it did not actually change is
rejected.  A unified diff is accepted as a fallback when the model returns one
instead of the full source.

This module never touches the network itself; it calls
``pulse.core.agent.chat_completion`` so tests can mock one function.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
from typing import Any, Dict, List, Optional, Sequence, Tuple

from . import agent
from .agent import AIError
from .util import atomic_write_text, backups_dir, ensure_dir


class PromptPatchError(Exception):
    """A proposal or an apply/revert request was rejected for a local reason."""


_MAX_FILE_CHARS = 400_000
_MAX_FILES = 8

_HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


# ----------------------------------------------------------------------------- helpers


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def _read(path: str) -> str:
    with open(path, "r", encoding="utf-8", errors="replace") as handle:
        return handle.read()


def _extract_json(text: str) -> Optional[Dict[str, Any]]:
    """Same contract as ``agent._extract_json``: a JSON object, fences allowed."""
    text = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*(.+?)```", text, flags=re.S)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        data = json.loads(text[start:end + 1])
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _normalise_source(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _apply_unified_diff(source: str, diff_text: str) -> str:
    """Apply a unified diff to ``source``.  Raises ValueError when it cannot."""
    src = source.splitlines()
    out: List[str] = []
    pos = 0
    lines = _normalise_source(diff_text).splitlines()
    i = 0
    saw_hunk = False
    while i < len(lines) and not lines[i].startswith("@@"):
        i += 1
    while i < len(lines):
        match = _HUNK_RE.match(lines[i])
        if not match:
            raise ValueError("unsupported diff line outside a hunk: %r" % lines[i][:60])
        saw_hunk = True
        old_start = int(match.group(1))
        old_count = int(match.group(2)) if match.group(2) is not None else 1
        start = old_start - 1 if old_count > 0 else old_start
        if start < pos or start > len(src):
            raise ValueError("hunk starts outside the file")
        out.extend(src[pos:start])
        pos = start
        i += 1
        while i < len(lines) and not lines[i].startswith("@@"):
            line = lines[i]
            if line.startswith("\\"):
                i += 1
                continue
            tag, body = line[:1], line[1:]
            if tag == " ":
                if pos >= len(src) or src[pos] != body:
                    raise ValueError("diff context does not match the file")
                out.append(src[pos])
                pos += 1
            elif tag == "-":
                if pos >= len(src) or src[pos] != body:
                    raise ValueError("diff removal does not match the file")
                pos += 1
            elif tag == "+":
                out.append(body)
            elif line == "":
                pass
            else:
                raise ValueError("unsupported diff line: %r" % line[:60])
            i += 1
    if not saw_hunk:
        raise ValueError("no unified diff hunk found")
    out.extend(src[pos:])
    text = "\n".join(out)
    if source.endswith("\n") or bool(re.search(r"\+.*\n$", diff_text or "")):
        text += "\n"
    return text


def _allowed_paths(paths: Sequence[str]) -> List[str]:
    if not paths:
        raise PromptPatchError("no files given: pass the file(s) to edit")
    allowed: List[str] = []
    seen = set()
    for raw in paths:
        path = os.path.abspath(os.path.expanduser(str(raw)))
        if os.path.isdir(path):
            raise PromptPatchError("%s is a directory; pass the files to edit" % raw)
        if not os.path.isfile(path):
            raise PromptPatchError("file not found: %s" % raw)
        if path not in seen:
            seen.add(path)
            allowed.append(path)
    if len(allowed) > _MAX_FILES:
        raise PromptPatchError("too many files (%d); pass at most %d at a time" % (len(allowed), _MAX_FILES))
    return allowed


def _resolve_edit_path(raw: Any, allowed: Sequence[str]) -> str:
    """Map a model-returned path to one of the files the user named."""
    if not isinstance(raw, str) or not raw.strip():
        raise AIError("the model returned an edit with no file path")
    candidate = raw.strip().strip('"').strip("'")
    absolute = os.path.abspath(os.path.expanduser(candidate))
    if absolute in allowed:
        return absolute
    joined = os.path.abspath(candidate)
    if joined in allowed:
        return joined
    # A bare file name (the model echoing basename) is accepted only when unique.
    base = os.path.basename(candidate.replace("\\", "/"))
    matches = [path for path in allowed if os.path.basename(path) == base]
    if len(matches) == 1 and "/" not in candidate and "\\" not in candidate:
        return matches[0]
    raise AIError("the model proposed editing %r, which is not one of the files given" % raw)


def _proposal_id(edits: Sequence[Dict[str, Any]]) -> str:
    parts = sorted("%s:%s" % (os.path.basename(e["path"]), e["old_hash"]) for e in edits)
    return "prompt-" + hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:10]


# ----------------------------------------------------------------------------- propose


def propose_from_prompt(instruction: str, paths: Sequence[str], snap: Optional[Dict[str, Any]] = None,
                        lints: Optional[Sequence[Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Ask the model for an edit to ``paths``; return a validated, unapplied proposal.

    Returns ``{"summary": str, "edits": [{"path", "diff", "new_source", "old_hash"}], "model": str}``.
    Raises :class:`agent.AIError` when AI is not configured, the model answers badly, or
    an edit targets anything other than the named files.
    Raises :class:`PromptPatchError` for local argument problems.
    """
    instruction = (instruction or "").strip()
    if not instruction:
        raise PromptPatchError("empty instruction: say what to change")
    allowed = _allowed_paths(paths)
    settings = agent.ai_settings()
    if not settings.get("configured"):
        raise AIError("AI is not configured. Set PULSE_API_KEY (or OPENAI_API_KEY / OPENROUTER_API_KEY), "
                      "or add a key in the app's Settings page.")

    sources: Dict[str, str] = {}
    blocks: List[str] = []
    for path in allowed:
        source = _read(path)
        if len(source) > _MAX_FILE_CHARS:
            raise PromptPatchError("%s is too large to send to a model (%d characters)" % (path, len(source)))
        sources[path] = source
        blocks.append("FILE %s\n----- BEGIN SOURCE -----\n%s\n----- END SOURCE -----" % (path, source))

    context = ""
    try:
        if snap:
            context = agent.build_context(snap, list(lints or []), max_chars=6000)
    except Exception:
        context = ""

    prompt = (
        "Edit the files below as the user asks. Return ONLY one JSON object, no markdown fences, in this shape:\n"
        '{"summary": "one sentence saying what changed and why", '
        '"edits": [{"path": "the exact file path given below", "new_source": "the complete new file content"}]}\n'
        "Rules:\n"
        "- Include only files that actually change. Each new_source must be the complete file, with every "
        "unrelated line kept exactly as it was.\n"
        "- Use the exact file path shown in the FILE line.\n"
        "- Make the smallest change that satisfies the request. Do not add comments explaining the edit.\n"
        "- If the request cannot be done safely, return edits: [] and say why in summary.\n\n"
        "User request:\n" + instruction + "\n\n" + "\n\n".join(blocks)
    )
    messages: List[Dict[str, str]] = [
        {"role": "system", "content": (
            "You are a careful senior software engineer editing code for a machine-learning project. "
            "You return exact, complete file contents in strict JSON.")},
    ]
    if context:
        messages.append({"role": "system", "content": "RUN CONTEXT (for background only):\n" + context})
    messages.append({"role": "user", "content": prompt})

    # Call through the module attribute so tests can mock agent.chat_completion.
    reply = agent.chat_completion(messages, max_tokens=4096, temperature=0.1)
    payload = _extract_json(reply)
    if payload is None:
        raise AIError("the model did not return valid JSON for the edit; try again")
    edits_in = payload.get("edits")
    if not isinstance(edits_in, list):
        raise AIError("the model's reply has no edits list; try again")
    if not edits_in:
        reason = str(payload.get("summary") or payload.get("rationale") or "").strip()
        raise AIError(reason or "the model did not propose an edit")

    edits: List[Dict[str, Any]] = []
    seen_paths = set()
    for item in edits_in[:6]:
        if not isinstance(item, dict):
            continue
        path = _resolve_edit_path(item.get("path") or item.get("file") or item.get("filename"), allowed)
        if path in seen_paths:
            raise AIError("the model returned more than one edit for %s in one reply; try again" % path)
        old = sources[path]
        new_source: Optional[str] = None
        raw_new = None
        for key in ("new_source", "content", "new_text", "source"):
            if isinstance(item.get(key), str):
                raw_new = item[key]
                break
        if raw_new is not None:
            new_source = _normalise_source(raw_new)
        elif isinstance(item.get("diff"), str):
            try:
                new_source = _normalise_source(_apply_unified_diff(old, item["diff"]))
            except ValueError as exc:
                raise AIError("the model's diff does not apply to %s: %s" % (os.path.basename(path), exc))
        else:
            raise AIError("the model's edit for %s has no new_source or diff" % os.path.basename(path))
        if not new_source.strip():
            raise AIError("the model returned an empty file for %s; refusing to apply" % os.path.basename(path))
        if new_source == old:
            continue
        rel = os.path.basename(path)
        from .lint import unified_diff
        edits.append({
            "path": path,
            "diff": unified_diff(old, new_source, fromfile="a/" + rel, tofile="b/" + rel),
            "new_source": new_source,
            "old_hash": _sha256(old),
        })
        seen_paths.add(path)
    if not edits:
        raise AIError("the model's reply did not change any file; try again with a more specific request")
    summary = str(payload.get("summary") or payload.get("rationale") or payload.get("title") or "AI edit").strip()
    return {"summary": summary[:400], "edits": edits, "model": str(settings.get("model") or "")}


# ----------------------------------------------------------------------------- apply / revert


def apply_proposal(proposal: Dict[str, Any], *, backup: bool = True) -> List[Dict[str, Any]]:
    """Write a proposal's edits.  All files are checked before any is written."""
    edits = proposal.get("edits") if isinstance(proposal, dict) else None
    if not isinstance(edits, list) or not edits:
        raise PromptPatchError("the proposal has no edits")
    current: Dict[str, str] = {}
    for edit in edits:
        path = edit.get("path") if isinstance(edit, dict) else None
        new_source = edit.get("new_source") if isinstance(edit, dict) else None
        if not isinstance(path, str) or not isinstance(new_source, str):
            raise PromptPatchError("malformed edit in the proposal")
        if not os.path.isfile(path):
            raise PromptPatchError("file not found: %s" % path)
        now = _read(path)
        if _sha256(now) != edit.get("old_hash"):
            raise PromptPatchError("%s changed since the edit was proposed; re-run the prompt"
                                   % os.path.basename(path))
        if now == new_source:
            raise PromptPatchError("%s already has the proposed content" % os.path.basename(path))
        current[path] = now

    proposal_id = _proposal_id(edits)
    folder = os.path.join(backups_dir(), "prompt", proposal_id)
    used_names: Dict[str, int] = {}
    results: List[Dict[str, Any]] = []
    for edit in edits:
        path, new_source = edit["path"], edit["new_source"]
        backup_path: Optional[str] = None
        if backup:
            ensure_dir(folder)
            base = os.path.basename(path)
            count = used_names.get(base, 0)
            used_names[base] = count + 1
            name = base if count == 0 else "%d-%s" % (count + 1, base)
            backup_path = os.path.join(folder, name)
            if not os.path.isfile(backup_path):
                atomic_write_text(backup_path, current[path])
        atomic_write_text(path, new_source)
        results.append({"path": path, "backup": backup_path, "diff": edit.get("diff", ""),
                        "lines": len(new_source.splitlines()), "applied": True})
    return results


def revert(path: str, backup_path: str) -> None:
    """Restore ``path`` from ``backup_path``."""
    path = os.path.abspath(os.path.expanduser(path))
    backup_path = os.path.abspath(os.path.expanduser(backup_path))
    if not os.path.isfile(backup_path):
        raise PromptPatchError("backup not found: %s" % backup_path)
    if not os.path.isdir(os.path.dirname(path)):
        raise PromptPatchError("the directory for %s no longer exists" % path)
    atomic_write_text(path, _read(backup_path))


# ----------------------------------------------------------------------------- CLI entry point

_USAGE = ('usage: pulse code --prompt "instruction" <file> [file ...] [--apply] [--yes] [--json]\n'
          '       Shows the proposed change and its diff. Nothing is written unless --apply is given.')


def _split_prompt_args(args: Sequence[str]) -> Tuple[Dict[str, Any], List[str]]:
    opts: Dict[str, Any] = {"apply": False, "yes": False, "json": False, "prompt": None}
    rest: List[str] = []
    tokens = list(args)
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if token in ("-h", "--help"):
            opts["help"] = True
        elif token == "--apply":
            opts["apply"] = True
        elif token in ("--yes", "-y"):
            opts["yes"] = True
        elif token == "--json":
            opts["json"] = True
        elif token in ("--prompt", "-p"):
            if i + 1 >= len(tokens):
                raise ValueError("--prompt needs an instruction")
            i += 1
            opts["prompt"] = tokens[i]
        elif token.startswith("--prompt="):
            opts["prompt"] = token.split("=", 1)[1]
        elif token.startswith("-p="):
            opts["prompt"] = token.split("=", 1)[1]
        elif token.startswith("--"):
            raise ValueError("unknown option %s" % token)
        elif token.startswith("-") and len(token) > 1 and not os.path.exists(token):
            raise ValueError("unknown option %s" % token)
        else:
            rest.append(token)
        i += 1
    return opts, rest


def _print_proposal(proposal: Dict[str, Any], out) -> None:
    out.write("\n")
    out.write("  PROPOSED  %s\n" % proposal.get("summary", "AI edit"))
    model = proposal.get("model")
    if model:
        out.write("  model     %s\n" % model)
    for edit in proposal.get("edits", []):
        out.write("\n  %s\n" % edit["path"])
        for line in edit.get("diff", "").splitlines():
            out.write("    " + line + "\n")
    out.write("\n")


def cli_prompt(args: Sequence[str]) -> int:
    """``pulse code --prompt ...``: propose, review, and optionally apply an AI edit."""
    try:
        opts, rest = _split_prompt_args(args)
    except ValueError as exc:
        sys.stderr.write("pulse code: %s\n" % exc)
        return 1
    if opts.get("help"):
        sys.stdout.write(_USAGE + "\n")
        return 0
    instruction = opts.get("prompt")
    if not instruction:
        sys.stderr.write(_USAGE + "\n")
        return 1
    if not rest:
        sys.stderr.write("pulse code: name at least one file to edit\n" + _USAGE + "\n")
        return 1

    lints: List[Dict[str, Any]] = []
    try:
        from . import lint
        for path in rest:
            if os.path.isfile(path) and path.endswith(".py"):
                lints.extend(f.to_dict() for f in lint.lint_file(path))
    except Exception:
        lints = []

    try:
        proposal = propose_from_prompt(instruction, rest, snap=None, lints=lints)
    except AIError as exc:
        sys.stderr.write("pulse code: %s\n" % exc)
        return 1
    except PromptPatchError as exc:
        sys.stderr.write("pulse code: %s\n" % exc)
        return 1

    applied: List[Dict[str, Any]] = []
    if opts.get("apply"):
        if not opts.get("yes"):
            if not sys.stdin.isatty():
                sys.stderr.write("pulse code: refusing to apply without --yes when input is not a terminal\n")
                return 1
            count = len(proposal.get("edits") or [])
            sys.stdout.write("Apply %d change%s? [y/N] " % (count, "" if count == 1 else "s"))
            sys.stdout.flush()
            answer = (sys.stdin.readline() or "").strip().lower()
            if answer not in ("y", "yes"):
                sys.stdout.write("\nnothing applied\n")
                return 0
        try:
            applied = apply_proposal(proposal)
        except PromptPatchError as exc:
            sys.stderr.write("pulse code: %s\n" % exc)
            return 1

    if opts.get("json"):
        payload = dict(proposal)
        if opts.get("apply"):
            payload["applied"] = applied
        sys.stdout.write(json.dumps(payload, indent=2, default=str) + "\n")
        return 0

    _print_proposal(proposal, sys.stdout)
    if applied:
        for item in applied:
            sys.stdout.write("  applied  %s\n" % item["path"])
            if item.get("backup"):
                sys.stdout.write("           backup: %s\n" % item["backup"])
        sys.stdout.write("\n")
    else:
        sys.stdout.write("  nothing was written. Re-run with --apply to write these changes.\n\n")
    return 0


__all__ = ["PromptPatchError", "propose_from_prompt", "apply_proposal", "revert", "cli_prompt"]
