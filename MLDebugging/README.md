# Lantas — a debugger for ML training runs

Lantas watches a training run while it happens and tells you what is wrong: a diverging loss,
a validation metric that lies, gradients that explode, a learning rate that is too high, a
`zero_grad()` in the wrong place. It comes as a **CLI** and a **local web app**, has **zero
required dependencies**, and never sends your data anywhere unless you configure an AI key.

This is Lantas 3.0 — the rebuild of the original Pulse 2.0 (`pulseml`). It has 60 check kinds
(all 54 finding kinds of the original, plus layer-level checks the original did not have), a
real static linter (`mllint`, 19 rules), a safe auto-fixer, a run-it-again **verify** step, an
optional AI assistant, a PDF report export, and the app. The command is `lantas` (the old
`pulse` command and `import pulse` still work). See [Known limits](#known-limits) for what is
not ported, and [COMPARE.md](COMPARE.md) for how to compare it with the original app.

## Quick start

```bash
pip install -e .                 # installs the `lantas` and `pulse` commands (version 3.0.0, imports as `pulse`)

lantas                           # opens the app in your browser (same as `pulse app`)
pulse app --port 8765 --no-browser

pulse demo diverging --run       # train a demo model that diverges, live
pulse demo healthy --run         # a healthy run: zero findings
pulse demo silent_bug --run      # zeroed labels + copied val_loss: perfect numbers, broken model
```

Python 3.9+ on macOS, Linux or Windows. No install step is required to try it: `python -m pulse`
works from this folder.

## The app

`pulse app` starts a small local server on `127.0.0.1` and opens a single-page app. It is
served by Python's standard library and needs no build step, no Node and no internet.

- **Runs** — every run on this machine with a loss sparkline, step, duration, status and
  severity counts. **New run** opens a launcher: type a script path or browse folders for a
  `.py` file, add arguments, or start one of the demos.
- **Run page** — verdict strip, live step / duration / metric / findings counters, and tabs:
  - **Overview** — loss chart (log scale by default when the range is wide), metrics,
    gradients/norms, learning rate, finding markers on the chart, "where the time goes",
    latest events.
  - **Findings** — severity-sorted cards with evidence, likely causes, things to try and
    confidence. Findings that were raised mid-run and stopped matching are kept under
    *Earlier in this run*. **Explain these** jumps to the assistant.
  - **Layers** — shape, dtype, device and live statistics (l2, std, zeros, NaN/Inf) for
    sampled tensors and hooked PyTorch layers.
  - **Code & Fixes** — mllint findings for the script, proposed fixes with a diff,
    **Apply fix** (with backup), **Revert**, **Re-run & verify**, and an AI patch box.
  - **Output** — crash card (exception, location, source line, traceback, variable values),
    captured stdout/stderr, events, run details.
  - **Assistant** — ask questions about the run; answers use its findings, numbers and code.
- **Live runs** — a run started from the app streams into the page (server-sent events):
  charts and findings update while the script trains. **Pause** stops sampling (training keeps
  running), **Resume** restarts it, and **Stop** interrupts the script and records the run as
  `stopped`. The same controls work for runs started from a terminal with `pulse run`.
- **Lint** — scan files or folders with mllint and **Apply safe fixes** in one click.
- **Assistant** — the same chat for any recorded run.
- **Settings** — sensitivity, sampling interval, tensor probe interval, PyTorch layer hooks,
  and the optional AI model / base URL / API key.

The server binds to `127.0.0.1` only. Every state-changing request needs the `X-Pulse: 1`
header and a same-origin `Origin` when one is sent, so another web page cannot drive it.

### Fix → verify in the app

1. Run the **diverging** demo (sidebar or *New run*).
2. Open **Code & Fixes** → **Apply fix** (sets `LR = 0.05`, backup saved).
3. Click **Re-run & verify**. Lantas re-runs the script and shows the comparison:
   **RECOVERED** — resolved / still present / new findings, before/after loss and score.

The result is stored in the run (`verify.json`) and shown on the run page as a panel, with
links to the before and after runs.

## The CLI

```
pulse                                open the app in your browser
pulse app [--port N] [--no-browser] [--run ID]
pulse run <script.py> [args...] [--cwd DIR] [--quiet] [--no-live] [--no-lint]
pulse watch [run]                    live tail of a run, or its report when it has finished
pulse <script.py>                    watch the run of this script that is going (or last ran)
pulse sessions [--json] [--limit N]  list runs
pulse analyze [run] [--json] [--markdown]
pulse report [run] [--markdown] [--out FILE]
pulse lint [paths...] [--fix] [--json] [--include-tests]
pulse code [paths...] [--fix]        alias for lint
pulse code --prompt "..." <files...> [--apply] [--yes] [--json]
                                     propose an AI edit, show the diff, apply on ask
pulse attach --pid N [--interval S]  attach to a running Python process (needs py-spy)
pulse autofix [--rounds N] [--dry-run] <script.py> [args...]
                                     run, apply safe fixes, re-run, up to N rounds
pulse run --headless <script.py>     start the autofix loop detached
pulse headless [stop [id|script]]    list or stop background autofix supervisors
pulse pause [run] | resume [run] | stop [run]
                                     pause, resume or stop a live run's sampling
pulse report [run] --pdf [--out FILE]  export the run report as a PDF
pulse pdf [run] [--out FILE]         same as report --pdf
pulse fix [run] [--apply] [--revert ID|all] [--id ID] [--json]
pulse verify [run] [--timeout S] [--json] [--attach]
pulse explain [run] [--ai] [--json]
pulse ask [run] "question" [--json]
pulse demo [healthy|diverging|silent_bug] [--run]
pulse config [show|set key value|path]
pulse version | help
```

A run reference is a full ID, a unique ID prefix, a run directory, or `latest` (the default).
`pulse verify` exits `0` for `RECOVERED`, `CLEAR`, `HEALTHY` and `IMPROVED`, and `2` otherwise.
With `--attach` it prints the re-run's step count live while the verification runs.

### Compatibility with Pulse 2.0

Scripts written for the original package keep working:

- `import pulse` gives you `auto_track(...)`, `shutdown()`, `track(name)`, `watch_model(...)`,
  `check_shape(value, "(B, 10)")`, `check_shapes({...})` and `__version__`.
- `pulse.disable_cloud()` is kept as a no-op: Lantas 3 has no cloud service or telemetry at all,
  so nothing is ever uploaded. It sets `PULSE_OFFLINE=1` and returns `None`.
- `auto_track()` accepts the old positional argument (`train_fn`). It ignores it by default;
  with `PULSE_DRY_RUN=1` it calls `train_fn` once first as a shape dry run
  (`pulse.core.shapes.dry_run`) and reports the shapes of its locals. Keyword arguments are
  `interval`, `depth`, `layer_hooks`, `script_path`, `session_id`; the old `throttle_interval`,
  `code_text`, `project_root` and `mode` are accepted and ignored.
- `pulse code --prompt "..." <files...> [--apply]` is back: it asks the configured model for an
  edit, shows the diff, and only writes with `--apply` (and a y/N answer unless `--yes`).
- The old cloud dashboard and the TUI/line-by-line modes are replaced by the local app:
  **Code & Fixes → Ask for a patch** (with diff review) and **Ask the assistant**.

### Example: catch, fix, prove

```bash
$ pulse demo diverging --run
  ... 4 critical findings: non-finite loss, non-finite val_loss, non-finite grad_norm, score regression ...

$ pulse fix latest
  PROPOSED fix-180f87b4be  WARNING Set LR to 0.05  [suspicious_lr]  diverging.py
           -LR = 2.4                # BUG: far above the stable range for this network (try 0.05)
           +LR = 0.05               # BUG: far above the stable range for this network (try 0.05)

$ pulse fix latest --apply
  applied fix-180f87b4be  Set LR to 0.05  (diverging.py:18)
           backup: ~/.pulse/backups/<run>/fix-180f87b4be/diverging.py

$ pulse verify latest
  RECOVERED  The problem is fixed
  before  ...  finished · 4 finding(s) · 9.5 s
  after   ...  finished · 1 finding(s) · 9.8 s
  RESOLVED (4)   Score regression, Non-finite value x3
  STILL PRESENT (0)
  loss  before: not finite   after: 0.1025 (fell 92.6% from start)
```

`pulse fix <run> --revert all` restores the file from the backup.

## What Lantas watches

`Monitor` samples the training thread from a background thread (it does not use `sys.settrace`),
so it follows plain Python loops, NumPy, PyTorch, TensorFlow/Keras, JAX and CuPy. It records
numbers by variable name (`loss`, `val_acc`, `grad_norm`, `lr`, ...), small tensors, and, when
`layer_hooks` is on and PyTorch is installed, every layer's activations and gradients. Each
reading costs microseconds; the run report shows the measured overhead (usually 1–2 %).

60 check kinds, grouped:

- **Loss and learning** — non-finite values, loss spike, diverging loss, plateau, stalled
  training, oscillating loss, frozen value, repeating values, never learned, progress lost,
  steps slowing down, periodic cycles (unshuffled data), quantised values, chance-level loss
  (ln classes), component collapse, widening train/val gap, objective gamed.
- **Validation and metrics** — validation regression, validation drift, overfitting, loss
  improves but metric does not, suspiciously perfect score, metric stagnant, score regression,
  validation mirrors training, identical train/validation series, eval unstable, entropy
  collapse, temperature collapse.
- **Relations and groups** — perplexity not equal to exp(loss), pair drift (`loss` vs
  `ema_loss`, ...), shard/worker groups diverged, one group outlier, hyperparameter out of
  range.
- **Optimisation** — exploding gradients, vanishing gradients, weights growing, learning-rate
  jump, wasted work, rising waste, pinned waste, growing class imbalance.
- **Hardware and system** — hardware under-used, throughput drop, throughput stalled, memory
  leak, counter stalled, thermal throttling risk, clock throttled, time sink (one wait line
  holds most of the run's time).
- **Tensors and layers** — non-finite tensor, dtype change, device change, all-zero tensor,
  tensor norm explosion, dead layer, activation explosion, vanishing layer gradient,
  exploding layer gradient.
- **Lifecycle** — run crashed (exception, file/line, source, traceback, variable values at the
  crash).

Findings that stop matching get a "cleared" time and move to *Earlier in this run*: a spike
that happened mid-run still matters. Sensitivity (`0.05` quiet … `0.95` eager, default `0.3`)
controls how eager the thresholds are.

## mllint — static checks for training code

`pulse lint` reads code without running it (AST-based, works for PyTorch, Keras and
scikit-learn code). 19 rules:

| Rule | What it catches |
| --- | --- |
| `softmax_before_ce` | `softmax` before `CrossEntropyLoss` / `cross_entropy` / `nll_loss` (also via a variable) |
| `sigmoid_before_bce` | `sigmoid` before `BCELoss` (switches to `BCEWithLogitsLoss`) |
| `sigmoid_with_bce_logits` | `sigmoid` before `BCEWithLogitsLoss` |
| `backward_without_step` | `backward()` but no `optimizer.step()` |
| `step_without_backward` | `optimizer.step()` but no `backward()` |
| `no_zero_grad` | gradients are never cleared |
| `zero_grad_after_step` | `zero_grad()` after `step()` in the loop |
| `scheduler_before_step` | `scheduler.step()` before `optimizer.step()` |
| `val_without_eval` | validation code runs the model in training mode |
| `eval_without_no_grad` | validation without `torch.no_grad()` / `inference_mode()` |
| `eval_without_train` | `model.eval()` is never undone with `model.train()` |
| `stale_validation` | `val_loss = loss` (validation copied from training) |
| `argmax_batch_dim` | `logits.argmax(dim=0)` reduces over the batch |
| `loss_append_without_item` | `losses.append(loss)` keeps the graph alive |
| `suspicious_lr` | LR too high/too low for Adam, SGD or manual updates (resolves constants and aliases) |
| `unshuffled_dataloader` | `DataLoader(shuffle=False)` for training, or `fit(shuffle=False)` |
| `keras_compile_no_metrics` | `compile()` without `metrics=` |
| `keras_no_validation` | `fit()` without validation data |
| `scaler_leak` | scaler / encoder fitted before `train_test_split()` |

Rules with a safe rewrite are marked `auto-fix`: `pulse lint --fix`, the Lint page's **Apply safe
fixes**, or the fix cards in the app. Every edit is written with a backup, checked against the
file hash, and can be reverted. `examples/torch_bugs.py` is a deliberately buggy script that
triggers 9 rules (4 auto-fixable).

## Assistant

- **Offline (default)** — a deterministic diagnostician answers from the run's numbers,
  findings, series, tensors, crash and source: `pulse explain`, `pulse ask`, the app chat, and
  the **Explain these** button. No key, no network.
- **With a model** — any OpenAI-compatible chat-completions endpoint: OpenAI, OpenRouter, a
  local Ollama or vLLM server. Set it in the app (**Settings**) or with environment variables
  (environment wins):

  ```bash
  export PULSE_API_KEY=sk-...                       # or OPENAI_API_KEY / OPENROUTER_API_KEY
  export PULSE_MODEL=gpt-4o-mini                    # optional
  export PULSE_API_BASE=https://api.openai.com/v1   # optional
  # or: pulse config set ai.api_key <key>
  ```

  With a key, answers are grounded in a compact text context of the run (findings, series
  statistics, tensors, source) and **Propose AI patch** can suggest a minimal edit for a file;
  you always review the diff before applying it.

## Demos and example

- `pulse demo healthy` — 5-class classifier that trains correctly; zero findings.
- `pulse demo diverging` — learning rate far too high: loss spikes, gradients explode, NaN;
  applying the proposed LR fix and verifying gives **RECOVERED**.
- `pulse demo silent_bug` — labels zeroed and `val_loss = loss`: 100 % validation accuracy that
  means nothing; Lantas flags `suspiciously_perfect` and `mirrored_metric`, mllint flags
  `stale_validation`.
- `examples/torch_bugs.py` — lint-only file with nine classic PyTorch mistakes.

`pulse demo <name>` copies the script to `~/.pulse/demos/` so fixes never touch the package.
Each new demo run started from the app refreshes that copy from the original.

## Where data lives

Everything is under `~/.pulse` (override with `PULSE_HOME`):

```
~/.pulse/
  config.json                 settings (sensitivity, intervals, layer hooks, AI model/key)
  runs/<session_id>/
    session.json              script, argv, cwd, pid, started, parent
    events.jsonl              readings, tensors, events (append-only stream of frames)
    state.json                live state written by the monitor
    control.jsonl             pause / resume / stop / set_interval from the app
    fixes.json                proposed / applied / reverted fixes for this run
    verify.json               latest before/after comparison
    output.log                stdout + stderr (runs started from the app)
  backups/<run>/<fix_id>/     original file before each applied fix
  demos/                      copies of the demo scripts
```

Reset an AI key with `pulse config set ai.clear true`, or edit `config.json`.

## Tests

```bash
python -m unittest discover -s tests -t .
```

129 tests, standard library only, about 65 seconds: lint rules and auto-fixes, shape checks,
stream/control/run lookup, zombie-safe process checks, watching a live run to its end, the full
run → analyse → fix → verify → revert pipeline on the three demos, the HTTP server (static
files, strict JSON, SSE streaming, POST guard, live pause → resume → stop controls, applying
all proposed fixes, lint, config, chat and error paths), the Pulse 2.0 top-level API
(`check_shape`, `check_shapes`, `disable_cloud`), the AI assistant paths (answer, explain,
patch proposal, offline fallback) against a local mock of an OpenAI-compatible API, a
positive and a negative case for each of the 17 ported checks, the attach/autofix/headless/
pause/shape-dry-run features, and the prompt-edit and PDF report modules. The detection
benchmark (`benchmarks/run_bench.py`) compares the detectors with the original Pulse 2.0.

## How it works

```
training process                         debugger
----------------                         --------
pulse/core/monitor.py   --frames-->   events.jsonl   --> pulse/core/analysis.py  (SessionAnalysis)
  background sampler                     stream.py        histories, tensors, findings, cleared
  + optional layer hooks                                  detect.py (60 checks, 0.15 s throttle)
                                                          |
pulse/core/runner.py  runs a script with                     +-- app/server.py  ->  static/ SPA
  `auto_track()` injected in memory;                         +-- cli.py         ->  terminal
  the script file is never modified.                         +-- brain.py       ->  headless reports
pulse/core/lint.py + fixer.py: AST rules and safe edits with backups.
pulse/core/verify.py: re-runs the script, compares findings and loss, writes verify.json.
pulse/core/agent.py: offline diagnostician + OpenAI-compatible client for chat, explain, patches.
```

- Runtime sampling never blocks training: frames go through a bounded queue; dropped frames are
  counted (`dropped` in the snapshot).
- `pulse.core.backend` auto-detects NumPy, PyTorch, TensorFlow, JAX and CuPy when they are
  installed; the core needs none of them.
- Python 3.9+; the package itself imports only the standard library.

## Known limits

- The PyTorch layer-hook sampler and the TensorFlow/Keras/JAX/CuPy adapters are written against
  those libraries' public APIs, but this machine has no PyTorch, TensorFlow, JAX or CuPy
  installed, so they were not exercised here. Plain Python/NumPy runs, the CLI, the app, lint,
  fixes, verify and the server are covered by the test suite.
- The AI features were tested in offline mode and with mocked provider responses; a live call
  needs your own API key.
- The app is a local single-user tool: it has no login and binds to loopback only.
- `pulse attach --pid N` needs `py-spy` (`pip install py-spy`) and, on Linux, root to read
  another process. It was tested with injected frames and its error paths, not against a real
  target process.
- The headless auto-fix loop (`pulse autofix`, `pulse run --headless`) is offline and
  deterministic: it applies only safe `mllint` fixes and re-runs. The original's AI agent,
  reviewer approval, scheduled audits and cloud destination are not part of it.
- The PDF export (`pulse report --pdf`) is a text-and-vector-chart run report. The original's
  per-tensor heatmap PDFs are not ported.
- The shape dry-run is opt-in (`PULSE_DRY_RUN=1` with a callable passed to `auto_track`), so a
  training function is never called twice by surprise.
- Not ported from Pulse 2.0: the TUI/line-by-line consoles, Pulse Cloud login/dashboard/fix
  sharing, telemetry, the licence/access-key gate, OpenRouter OAuth sign-in, the approver
  model, remote admin/webhook lockdown, and isolated proxy-model experiments.
- The "beats Claude" claim on the original website (Bench50: 39/51 vs 29/51) was run by the
  original developers, is not independently replicated, and cannot be checked here: the
  51-case set and Claude access are not included. What we did measure is the deterministic
  detector parity — see [benchmarks/RESULTS.md](benchmarks/RESULTS.md) (42/42 faults, 16/16
  healthy runs clean, same as the original) and [COMPARE.md](COMPARE.md).
