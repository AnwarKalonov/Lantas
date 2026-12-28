"""The AI layer - optional, and never required.

Pulse works with zero keys: the offline diagnostician turns findings, evidence
and lint results into root-cause explanations and concrete next steps using
deterministic rules. When an OpenAI-compatible API key is configured
(OpenRouter, OpenAI, a local Ollama/vLLM server), the same context is sent to
a model for open-ended questions and patch proposals.

Configuration (environment wins over ``~/.pulse/config.json``):

    PULSE_API_KEY    key for the chat-completions API
    PULSE_API_BASE   base URL (default https://api.openai.com/v1, or OpenRouter
                     when OPENROUTER_API_KEY is set)
    PULSE_MODEL      model id (default gpt-4o-mini, or openai/gpt-4o-mini on OpenRouter)

The config file's ``ai`` object (base_url, model, api_key) is what the app's
Settings page writes (owner-only permissions).
"""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

from .util import load_config, save_config


class AIError(Exception):
    pass


def ai_settings() -> Dict[str, Any]:
    """Resolve effective AI settings from env vars and config."""
    config = load_config().get("ai") or {}
    key = (os.environ.get("PULSE_API_KEY") or "").strip()
    base = (os.environ.get("PULSE_API_BASE") or "").strip()
    model = (os.environ.get("PULSE_MODEL") or "").strip()
    source = ""
    if not key:
        if os.environ.get("OPENROUTER_API_KEY"):
            key = os.environ["OPENROUTER_API_KEY"].strip()
            base = base or "https://openrouter.ai/api/v1"
            model = model or "openai/gpt-4o-mini"
            source = "env:OPENROUTER_API_KEY"
        elif os.environ.get("OPENAI_API_KEY"):
            key = os.environ["OPENAI_API_KEY"].strip()
            base = base or "https://api.openai.com/v1"
            model = model or "gpt-4o-mini"
            source = "env:OPENAI_API_KEY"
    if not key and config.get("api_key"):
        key = str(config["api_key"]).strip()
        source = "config"
    base = base or str(config.get("base_url") or "").strip() or "https://api.openai.com/v1"
    model = model or str(config.get("model") or "").strip() or "gpt-4o-mini"
    return {"api_key": key, "base_url": base.rstrip("/"), "model": model, "configured": bool(key),
            "source": source}


def chat_completion(messages: List[Dict[str, str]], *, max_tokens: int = 1200,
                    temperature: float = 0.2, timeout: float = 90.0) -> str:
    settings = ai_settings()
    if not settings["configured"]:
        raise AIError("AI is not configured. Set PULSE_API_KEY (or OPENAI_API_KEY / OPENROUTER_API_KEY), "
                      "or add a key in the app's Settings page.")
    url = settings["base_url"] + "/chat/completions"
    payload = {"model": settings["model"], "messages": messages,
               "temperature": temperature, "max_tokens": max_tokens}
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"), method="POST",
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + settings["api_key"],
                 "HTTP-Referer": "https://residualml.com", "X-Title": "Pulse"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = json.loads(response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", "replace")[:400]
        except Exception:
            pass
        raise AIError(f"the model API returned HTTP {exc.code}: {detail or exc.reason}")
    except urllib.error.URLError as exc:
        raise AIError(f"could not reach the model API at {settings['base_url']}: {exc.reason}")
    except Exception as exc:
        raise AIError(f"model request failed: {type(exc).__name__}: {exc}")
    try:
        choices = body.get("choices") or []
        message = choices[0].get("message") or {}
        content = message.get("content")
        if isinstance(content, list):
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        if not content:
            raise AIError("the model returned an empty answer")
        return str(content).strip()
    except AIError:
        raise
    except Exception as exc:
        raise AIError(f"unexpected response from the model API: {exc}")


# ----------------------------------------------------------------------------- context


def _numbered(source: str, limit: int = 500) -> str:
    lines = source.splitlines()
    shown = lines[:limit]
    text = "\n".join(f"{i + 1:>4} | {line}" for i, line in enumerate(shown))
    if len(lines) > limit:
        text += f"\n... ({len(lines) - limit} more lines not shown)"
    return text


def read_script(script: Optional[str], limit_lines: int = 500) -> str:
    if not script or not os.path.isfile(script):
        return ""
    try:
        with open(script, "r", encoding="utf-8", errors="replace") as handle:
            return _numbered(handle.read(400_000), limit_lines)
    except OSError:
        return ""


def build_context(snap: Dict[str, Any], lints: Optional[List[Dict[str, Any]]] = None,
                  script_source: Optional[str] = None, max_chars: int = 16000) -> str:
    parts: List[str] = []
    parts.append(f"RUN {snap.get('id')} | {snap.get('status')} | {snap.get('duration')}s | step {snap.get('step')}")
    parts.append(f"SCRIPT {snap.get('script')}")
    verdict = snap.get("verdict") or {}
    parts.append(f"VERDICT {verdict.get('title')}: {verdict.get('detail')}")
    findings = snap.get("findings") or []
    if findings:
        lines = [f"FINDINGS ({len(findings)}):"]
        for finding in findings[:16]:
            step = f" at step {finding.get('step')}" if finding.get("step") is not None else ""
            lines.append(f"- [{finding.get('severity', '').upper()}] {finding.get('check')} on `{finding.get('variable')}`{step}: {finding.get('message')}")
            values = finding.get("values") or {}
            if values:
                lines.append("  evidence: " + ", ".join(f"{k}={v}" for k, v in list(values.items())[:8]))
            if finding.get("causes"):
                lines.append("  likely causes: " + "; ".join(finding["causes"]))
            if finding.get("fixes"):
                lines.append("  suggested fixes: " + "; ".join(finding["fixes"]))
        parts.append("\n".join(lines))
    else:
        parts.append("FINDINGS: none")
    cleared = snap.get("cleared_findings") or []
    if cleared:
        lines = ["EARLIER FINDINGS (raised mid-run, no longer active):"]
        for finding in cleared[:10]:
            at = f" at step {finding.get('step')}" if finding.get("step") is not None else ""
            lines.append(f"- [{finding.get('severity', '').upper()}] {finding.get('check')} on `{finding.get('variable')}`{at}: {finding.get('message')}")
        parts.append("\n".join(lines))
    series = snap.get("series") or {}
    if series:
        lines = ["SERIES (first -> last, readings):"]
        for name, info in list(series.items())[:24]:
            lines.append(f"- {name}: {info.get('first')} -> {info.get('last')} ({info.get('n')} readings)")
        parts.append("\n".join(lines))
    tensors = snap.get("tensors") or []
    if tensors:
        lines = ["TENSORS:"]
        for tensor in tensors[:24]:
            stats = tensor.get("stats") or {}
            bits = ", ".join(f"{k}={round(v, 5) if isinstance(v, float) else v}" for k, v in stats.items()
                             if k in ("l2", "std", "abs_mean", "zero_frac", "nan", "inf"))
            lines.append(f"- {tensor['name']} shape={tensor.get('shape')} {bits}")
        parts.append("\n".join(lines))
    crash = snap.get("crash")
    if crash:
        parts.append(f"CRASH {crash.get('type')}: {crash.get('message')} at {os.path.basename(crash.get('file') or '')}:{crash.get('line')}")
        if crash.get("traceback"):
            parts.append("TRACEBACK (tail):\n" + crash["traceback"][-1800:])
    if lints:
        lines = [f"LINT ({len(lints)}):"]
        for item in lints[:24]:
            location = f"{os.path.basename(item.get('file', ''))}:{item.get('line')}"
            lines.append(f"- [{item.get('severity', 'info').upper()}] {item.get('rule')} {location}: {item.get('message')}")
        parts.append("\n".join(lines))
    text = "\n\n".join(parts)
    if script_source:
        # The code matters most, so it is never dropped: shorten the findings text instead. If the
        # script alone fills the budget, keep the findings and show only the head of the script.
        source_block = "SCRIPT SOURCE (numbered):\n" + script_source
        room = max_chars - len(source_block) - 2
        if room >= 600:
            if len(text) > room:
                text = text[: room - 40] + "\n... (context truncated for length)"
            text = text + "\n\n" + source_block
        else:
            room = max_chars - len(text) - 60
            if room > 0:
                text = text + "\n\n" + source_block[:room] + "\n... (script truncated)"
            else:
                text = source_block[: max_chars - 60] + "\n... (context truncated for length)"
    elif len(text) > max_chars:
        text = text[: max_chars - 60] + "\n... (context truncated for length)"
    return text


SYSTEM_PROMPT = (
    "You are Pulse, a senior machine-learning debugging assistant built into a training-run debugger. "
    "You receive the exact numerical findings, evidence, lint results and source code of one training run. "
    "Rules:\n"
    "- Ground every claim in the numbers or code given. Never invent values or lines.\n"
    "- The deterministic findings can be right or wrong. If the evidence looks healthy, say so.\n"
    "- Prefer the smallest change that fixes the root cause. Explain why it should work.\n"
    "- Be direct and concrete: short paragraphs, numbered steps, exact variable and file names.\n"
    "- If you cannot determine the cause from the context, say what to log or check next."
)


# ----------------------------------------------------------------------------- offline diagnostician


def _fmt(value: Any) -> str:
    try:
        return f"{float(value):.5g}"
    except (TypeError, ValueError):
        return str(value)


def offline_summary(snap: Dict[str, Any], lints: Optional[List[Dict[str, Any]]] = None) -> str:
    """Structured, rule-based explanation of a run. No model needed."""
    out: List[str] = []
    status = snap.get("status")
    verdict = snap.get("verdict") or {}
    findings = [f for f in (snap.get("findings") or [])]
    crit = [f for f in findings if f.get("severity") == "critical"]
    warn = [f for f in findings if f.get("severity") == "warning"]
    info = [f for f in findings if f.get("severity") == "info"]
    out.append(f"{verdict.get('title', 'Run summary')} — {verdict.get('detail', '')}".strip())
    out.append("")
    if crit or warn:
        out.append("What went wrong")
        for finding in (crit + warn)[:4]:
            step = f" at step {finding.get('step')}" if finding.get("step") is not None else ""
            out.append(f"- {finding.get('title')} on {finding.get('variable')}{step}: {finding.get('message')}")
        out.append("")
        top = (crit + warn)[0]
        if top.get("causes"):
            out.append(f"Most likely root cause — {top.get('title')}")
            for cause in top["causes"][:3]:
                out.append(f"- {cause}")
            out.append("")
        if top.get("fixes"):
            out.append("Do this first")
            for index, fix in enumerate(top["fixes"][:4], 1):
                out.append(f"{index}. {fix}")
            out.append("")
    elif snap.get("crash"):
        out.append("The run crashed. Read the traceback in the Output tab; the failing line is highlighted in the crash card.")
        out.append("")
    else:
        out.append("No runtime anomalies were detected. Series tracked: "
                   + ", ".join(list((snap.get("series") or {}).keys())[:8]) + ".")
        out.append("")
    fixable = [l for l in (lints or []) if l.get("fixable")]
    if lints:
        out.append(f"Static checks (mllint): {len(lints)} finding(s)"
                   + (f", {len(fixable)} with a safe automatic fix" if fixable else ""))
        for item in lints[:3]:
            out.append(f"- [{item.get('severity')}] {item.get('rule')} at line {item.get('line')}: {item.get('message')}")
        if fixable:
            out.append(f"Apply the safe fixes from the Fixes tab (or run: pulse fix {snap.get('id')} --apply), "
                       f"then re-run to verify.")
        out.append("")
    loss = None
    for name, info in (snap.get("series") or {}).items():
        role = info.get("role") or {}
        if role.get("loss") and not role.get("validation") and name.lower() in ("loss", "train_loss"):
            loss = (name, info)
            break
    if loss:
        name, info = loss
        out.append(f"{name}: {_fmt(info.get('first'))} -> {_fmt(info.get('last'))} over {info.get('n')} readings "
                   f"(best {_fmt(info.get('min'))}, worst {_fmt(info.get('max'))}).")
    out.append("")
    out.append("This answer was produced offline from the deterministic findings. Add a model key in Settings "
               "for open-ended AI analysis and patch proposals.")
    return "\n".join(out).strip()


def offline_answer(question: str, snap: Dict[str, Any], lints: Optional[List[Dict[str, Any]]] = None) -> str:
    q = (question or "").lower()
    findings = snap.get("findings") or []
    crit = [f for f in findings if f.get("severity") == "critical"]
    warn = [f for f in findings if f.get("severity") == "warning"]
    top = (crit + warn + findings)[:1]

    if snap.get("crash") and any(word in q for word in ("crash", "error", "traceback", "exception", "why")):
        crash = snap["crash"]
        lines = [f"The run crashed with {crash.get('type')}: {crash.get('message')}",
                 f"at {os.path.basename(crash.get('file') or '')}:{crash.get('line')}"
                 + (f" — `{crash.get('code')}`" if crash.get("code") else "")]
        if crash.get("values"):
            lines.append("Values at the crash: " + ", ".join(f"{k}={_fmt(v)}" for k, v in crash["values"].items()))
        lines.append("Fix the failing line shown in the Output tab, then re-run to verify.")
        return "\n".join(lines)

    if any(word in q for word in ("fix", "change", "patch", "next", "do", "improve", "solve", "repair")):
        lines = ["Suggested next steps:"]
        index = 1
        for finding in (crit + warn)[:3]:
            for fix in (finding.get("fixes") or [])[:2]:
                lines.append(f"{index}. {fix}  (for {finding.get('title')} on {finding.get('variable')})")
                index += 1
        fixable = [l for l in (lints or []) if l.get("fixable")]
        if fixable:
            lines.append(f"{index}. Apply the {len(fixable)} safe lint fix(es) in the Fixes tab.")
            index += 1
        if index == 1:
            lines.append("No fixes are needed from the runtime checks. "
                         + ("Review the lint findings for code-level improvements." if lints else
                            "Keep the run going and watch the series."))
        lines.append("After changing code, use 'Re-run & verify' to confirm the findings are gone.")
        return "\n".join(lines)

    if any(word in q for word in ("loss", "diverg", "spike", "nan", "stuck", "plateau", "converg")):
        related = [f for f in findings if any(k in (f.get("check") or "") for k in
                                              ("loss", "divergence", "nonfinite", "plateau", "stagnation",
                                               "never_learned", "frozen", "oscillation", "norm"))]
        series = {k: v for k, v in (snap.get("series") or {}).items() if (v.get("role") or {}).get("loss")}
        lines = []
        for name, info in series.items():
            lines.append(f"{name}: first {_fmt(info.get('first'))}, last {_fmt(info.get('last'))}, "
                         f"min {_fmt(info.get('min'))}, max {_fmt(info.get('max'))}, {info.get('n')} readings.")
        if related:
            lines.append("")
            for finding in related[:3]:
                lines.append(f"- {finding.get('message')}")
                if finding.get("causes"):
                    lines.append("  Likely: " + "; ".join(finding["causes"][:3]))
                if finding.get("fixes"):
                    lines.append("  Try: " + finding["fixes"][0])
        elif series:
            lines.append("No loss-related anomalies were detected.")
        else:
            lines.append("No loss-like series were tracked. Name the variable 'loss' (or val_loss) so it is recognised.")
        return "\n".join(lines)

    if any(word in q for word in ("acc", "metric", "f1", "score", "overfit", "valid")):
        related = [f for f in findings if any(k in (f.get("check") or "") for k in
                                              ("metric", "overfit", "val_", "score", "perfect", "regression", "drift"))]
        series = {k: v for k, v in (snap.get("series") or {}).items()
                  if (v.get("role") or {}).get("metric") or (v.get("role") or {}).get("validation")}
        lines = [f"{name}: first {_fmt(info.get('first'))}, last {_fmt(info.get('last'))} ({info.get('n')} readings)."
                 for name, info in series.items()]
        if related:
            lines.append("")
            for finding in related[:3]:
                lines.append(f"- {finding.get('message')}")
                if finding.get("fixes"):
                    lines.append("  Try: " + finding["fixes"][0])
        elif series:
            lines.append("Metrics and validation series look consistent with the loss.")
        return "\n".join(lines) or "No metric or validation series were found in this run."

    if any(word in q for word in ("lint", "static", "code")):
        if not lints:
            return "No lint findings for this run's script."
        lines = [f"{len(lints)} lint finding(s):"]
        for item in lints[:8]:
            lines.append(f"- [{item.get('severity')}] {item.get('rule')} line {item.get('line')}: {item.get('message')}")
        return "\n".join(lines)

    return offline_summary(snap, lints)


# ----------------------------------------------------------------------------- AI entry points


def answer(question: str, snap: Dict[str, Any], lints: Optional[List[Dict[str, Any]]] = None,
           history: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
    """Answer a question about a run. Uses the configured model, else the offline diagnostician."""
    settings = ai_settings()
    if not settings["configured"]:
        return {"reply": offline_answer(question, snap, lints), "mode": "offline", "model": None}
    script = read_script(snap.get("script"))
    context = build_context(snap, lints, script)
    messages: List[Dict[str, str]] = [{"role": "system", "content": SYSTEM_PROMPT},
                                      {"role": "system", "content": "RUN CONTEXT:\n" + context}]
    for item in (history or [])[-8:]:
        role = item.get("role") if isinstance(item, dict) else None
        content = item.get("content") if isinstance(item, dict) else None
        if role in ("user", "assistant") and isinstance(content, str) and content.strip():
            messages.append({"role": role, "content": content[:4000]})
    messages.append({"role": "user", "content": question})
    try:
        reply = chat_completion(messages)
        return {"reply": reply, "mode": "ai", "model": settings["model"]}
    except AIError as exc:
        return {"reply": f"AI request failed: {exc}\n\n---\n\n{offline_answer(question, snap, lints)}",
                "mode": "offline", "model": settings["model"], "error": str(exc)}


def explain(snap: Dict[str, Any], lints: Optional[List[Dict[str, Any]]] = None, use_ai: bool = False) -> Dict[str, Any]:
    settings = ai_settings()
    if use_ai and settings["configured"]:
        question = ("Explain this run like a senior ML engineer: what is the root cause of the most important "
                    "finding (or confirm the run is healthy), why the evidence points there, and the smallest "
                    "code change that should fix it.")
        return answer(question, snap, lints)
    text = offline_summary(snap, lints)
    if not settings["configured"]:
        return {"reply": text, "mode": "offline", "model": None}
    return {"reply": text, "mode": "offline", "model": None}


def propose_patch(instruction: str, snap: Dict[str, Any], lints: Optional[List[Dict[str, Any]]] = None,
                  script_path: Optional[str] = None, source: Optional[str] = None) -> Dict[str, Any]:
    """Ask the model for a minimal patch as search/replace edits. Returns a fix dict."""
    settings = ai_settings()
    if not settings["configured"]:
        raise AIError("AI is not configured. Add a key in Settings (or set PULSE_API_KEY) to generate patches.")
    script_path = script_path or snap.get("script")
    if not script_path or not os.path.isfile(script_path):
        raise AIError("the script for this run no longer exists, so there is nothing to patch")
    if source is None:
        with open(script_path, "r", encoding="utf-8", errors="replace") as handle:
            source = handle.read()
    context = build_context(snap, lints, _numbered(source))
    prompt = (
        "Propose the smallest code change to the script that fixes the problem described in the run context.\n"
        f"User instruction (may be empty): {instruction or 'fix the most important finding'}\n\n"
        "Reply with ONLY one JSON object, no markdown fences, in this exact shape:\n"
        '{"title": "short imperative title", "rationale": "why this fixes it, 1-3 sentences", '
        '"confidence": 0.0, "edits": [{"old": "exact existing lines from the file, copied verbatim", '
        '"new": "replacement lines"}]}\n'
        "Rules: every \"old\" string must occur exactly once in the file and include the full line(s) so the "
        "match is unambiguous; keep indentation exactly; make at most 3 edits; do not rewrite whole functions "
        "when one line changes; do not touch unrelated code. If no change is justified, return edits: []."
    )
    messages = [{"role": "system", "content": SYSTEM_PROMPT},
                {"role": "system", "content": "RUN CONTEXT:\n" + context},
                {"role": "user", "content": prompt}]
    reply = chat_completion(messages, max_tokens=1400)
    payload = _extract_json(reply)
    if payload is None:
        raise AIError("the model did not return valid JSON for the patch; try again")
    edits_in = payload.get("edits")
    if not isinstance(edits_in, list) or not edits_in:
        raise AIError(payload.get("rationale") or "the model did not propose a change")
    edits = []
    for item in edits_in[:6]:
        if not isinstance(item, dict):
            continue
        old, new = item.get("old"), item.get("new")
        if not isinstance(old, str) or not isinstance(new, str) or old == new or not old:
            continue
        count = source.count(old)
        if count != 1:
            raise AIError(f"the proposed edit does not match the file exactly once (matched {count} time(s)): "
                          f"{old[:60]!r}")
        start = source.index(old)
        end = start + len(old)
        start_line = source.count("\n", 0, start) + 1
        start_col = start - (source.rfind("\n", 0, start) + 1)
        end_line = source.count("\n", 0, end) + 1
        end_col = end - (source.rfind("\n", 0, end) + 1)
        edits.append({"start": [start_line, start_col], "end": [end_line, end_col], "text": new})
    if not edits:
        raise AIError("the model's edits were empty or malformed; try again")
    return {"title": str(payload.get("title") or "AI patch")[:120],
            "rationale": str(payload.get("rationale") or "")[:900],
            "confidence": payload.get("confidence"),
            "edits": edits}


def _extract_json(text: str) -> Optional[Dict[str, Any]]:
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
