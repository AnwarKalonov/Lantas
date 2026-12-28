# How to compare Lantas with the original Pulse app

You have two copies of the product on this machine:

- **Original Pulse 2.0** lives in `pulse-env/` (Python 3.9 venv, package `pulse` 2.0.x). Treat it as
  read-only. Its package name is `pulse`.
- **Lantas** (the rebuild, formerly Pulse 3.0) is this folder, installed editable in `.venv/`
  (distribution `lantas` 3.0.0, commands `lantas` and `pulse`). Its import name is **also** `pulse`.

Both packages are called `pulse`, so never import them in one interpreter, and never run the
original from the project root (its `cd` path would put our `pulse/` first). Use `/tmp` for the
original and absolute paths.

## 1. What the original CLI does (observed here)

Run from `/tmp`, with no changes to the original:

```bash
cd /tmp
/Users/anwarkalonov/Desktop/MLDebugging/pulse-env/bin/python -m pulse --help
/Users/anwarkalonov/Desktop/MLDebugging/pulse-env/bin/python -m pulse --version
```

What I saw:

- `--help` prints the Pulse usage text and exits `0`.
- `--version` prints `pulse unknown` and exits `0` (`version` without dashes is not a command; it
  prints usage and exits `1`).
- **Running a script needs setup first.** `pulse run train.py` printed
  `--- Pulse Cloud Authentication ---` and asked `(s)ign up [default] / (l)og in / (r)ecover account`.
  With no terminal it ended with `EOFError: EOF when reading a line`. So the original wants an
  account sign-in, or the offline switch, before it will run.
- **Offline mode works with no account.** Both of these ran the script locally and exited `0`:

  ```bash
  pulse-env/bin/python -m pulse run --offline /tmp/compare/train.py
  PULSE_OFFLINE=1 pulse-env/bin/python -m pulse run /tmp/compare/train.py
  ```

  The banner said `Running locally -- not signed in to Pulse Cloud`, `Auto-fix: ON`, and it
  tracked `loss, acc, lr, step`. `--stream` writes a folder to `.pulse_stream/<id>` beside the
  script and prints: `Watch it with: python -m pulse.brain <that folder> --model <model>`.
- **License gate:** the code calls `pulse_license.require()` for most commands, but
  `pulse_license.enforced()` returns `bool(GRANT_PUBLIC_KEY.strip())`, which is `False` in this
  installed build. No access key was asked for. Do not edit or bypass that check; if a future
  build enforces keys, the CLI needs a key from its vendor.
- **Settings location:** the original reads `~/.pulse` (or `PULSE_CACHE_DIR`), not `PULSE_HOME`.
  With your existing `~/.pulse` settings, `pulse run --offline train.py` started with no
  questions and picked your configured agent. With an empty `PULSE_CACHE_DIR` it first asks you
  to select an agent/provider from a numbered list, so use a real terminal for that first run.
  Lantas reads `PULSE_HOME` (default `~/.pulse`), so set `PULSE_HOME=/tmp/lantas-home` to keep
  its runs separate from your real ones.

## 2. Side by side on the same training script

Make one script both tools can read, in `/tmp/compare/train.py`:

```python
lr = 2.4
loss = 1.2
for step in range(1, 15):
    loss = loss * (1.0 + 0.9 * (lr - 0.05))
    if loss > 1e6:
        loss = float("nan")
    print(f"step {step} loss {loss:.4f}")
```

Then, from `/tmp/compare`:

```bash
ROOT=/Users/anwarkalonov/Desktop/MLDebugging

# Original Pulse 2.0 (offline; uses your ~/.pulse settings)
$ROOT/pulse-env/bin/python -m pulse run --offline train.py

# Lantas (keep its runs in a separate home so your real runs stay clean)
PULSE_HOME=/tmp/lantas-home $ROOT/.venv/bin/python -m pulse run train.py
```

Observed on this script:

- The original printed its ready banner, `Tracked: loss, acc, lr, step`, ran the script and
  exited `0`. It printed no findings report in a plain non-interactive shell, because its console
  is interactive; use a real terminal, or `--stream` and `pulse.brain`, to see its findings.
- Lantas printed its report: `1 critical issue found` (`loss is NaN`), the finding, and
  `LINT (1 in train.py) WARNING suspicious_lr line 3` (LR 2.4 is too high).

To compare more than the terminal:

```bash
# Original: list runs (it prints the pulse.brain watch command when you use --stream)
$ROOT/pulse-env/bin/python -m pulse sessions

# Lantas: list runs, full analysis, reports
PULSE_HOME=/tmp/lantas-home $ROOT/.venv/bin/python -m pulse sessions
PULSE_HOME=/tmp/lantas-home $ROOT/.venv/bin/python -m pulse analyze latest --json
PULSE_HOME=/tmp/lantas-home $ROOT/.venv/bin/python -m pulse report latest --markdown
PULSE_HOME=/tmp/lantas-home $ROOT/.venv/bin/python -m pulse report latest --json --out latest.json
```

`import pulse; pulse.auto_track()` works in both, because both packages are named `pulse`. In the
original, call `pulse.disable_cloud()` first (or set `PULSE_OFFLINE=1`) so it does not ask you to
sign in. In Lantas, `disable_cloud()` is a no-op that sets the same variable; nothing is uploaded
anyway.

## 3. Detector against detector on identical data (the fair test)

The CLI compares user experience. To compare the **detectors** exactly, feed both engines the
same histories. That is what `benchmarks/` does:

```bash
.venv/bin/python benchmarks/run_bench.py \
    --json benchmarks/results.json --md benchmarks/RESULTS.md
```

How it works:

- `benchmarks/cases.py` holds 42 faulty and 16 healthy scenarios. Each is a small dict of
  histories (`loss`, `val_loss`, `grad_norm`, `lr`, ... and tensor stats for tensor cases).
  It imports nothing from either `pulse`.
- `run_bench.py` loads our `pulse.core.detect.DetectionEngine` (in `.venv`) and feeds every
  history as a growing prefix (so the real confirmation logic runs).
- Then it starts `pulse-env/bin/python benchmarks/original_engine.py` with `cwd=/tmp` and
  `PYTHONPATH` removed. That helper imports `pulse.pulse_detect.DetectionEngine` from
  `pulse-env` and runs the same cases. It refuses to continue if it imported the wrong `pulse`.
- Both run with `sensitivity=0.3, confirmations=2, rearm_after=3`.

Results saved in `benchmarks/RESULTS.md`: **both engines detected 42/42 faults and left 16/16
healthy runs clean, with 0 false positives and 0 errors.** The difference is extra warnings on
9 faulty cases where Lantas raised `never_learned` and the original did not (and `overfitting` on
one long case); our `never_learned` is the older, simpler version without the original's
precision guards. That does not change the pass/fail score or add noise on healthy runs.

To add your own case, open `benchmarks/cases.py` and add either:

```python
fault("my_case", {"loss": [...values...], "grad_norm": [...]}, ["norm_explosion"], "what is wrong")
healthy("my_clean_case", {"loss": [...values...]}, "what is normal")
```

then run the command above again. The script exits `0` only when every fault is detected, no
healthy case raises a warning, and neither engine errors.

The `pulse` name clash is the one trap: if you run `pulse-env/bin/python` from this project
folder, `import pulse` loads our `pulse/`, not the original. Always run the original helper from
`/tmp`.

## 4. AI debugging and the "beats Claude" claim

The original site (`residualml.com`) claims **Bench50**: 51 defects in real project code scored by
hidden behavioural tests. It says Pulse fixed **39/51** and Claude Code with Opus 5.5 fixed
**29/51**, at $0.33 vs $0.59 per fixed case, with median fix time 6.5 min vs 2.2 min, paired
`p = 0.031`. The site itself notes: *"Run by the Pulse developers and not independently
replicated"*, and that cost bases differ. An earlier 11-task set was 11 vs 9 (`p = 0.50`), and an
older PyPI benchmark had Pulse at **15/28** vs Claude Code at **18/28**.

**Can you verify it here? No.** Reasons:

- Bench50's 51 cases and their hidden tests are not in `pulse-env/` or this repo. They were not
  released with the package.
- Claude Code / Opus 5.5 credentials are not set up on this machine. The only AI key present is
  in `~/.pulse/keys.json` for the original's own provider (Gemini), and it is not a Claude key.
- Lantas's AI layer is an optional chat-completions assistant (OpenAI-compatible key via
  `PULSE_API_KEY` or Settings), with offline explanations and diff proposals. It is not the
  original's autonomous agent loop, so there is no like-for-like "agent fixed the bug" number to
  compare.

To check the claim the way the vendor did, you would need to: get the 51-case set and their
hidden tests; give Pulse 2.0 and Claude Code (Opus 5.5) the same cases, models and seeds; score
each run only by the hidden tests; record fixes, cost and median time; and run a paired test.
Until someone does that independently, the 39/51 vs 29/51 result is a vendor claim, not something
this repo repeats.

What we did measure is narrower and reproducible: **42/42 synthetic detector faults and 16/16
clean healthy runs for both engines** (section 3). That says the ported detectors match the
original on these faults. It says nothing about beating Claude at debugging.

## 5. First five comparisons to run

1. `--help` on both CLIs and compare the command list.
2. Run the same `train.py` on both (`--offline` for the original) and compare what each printed.
3. Run the diverging demo: Lantas `pulse demo diverging --run`; original on the same script with
   `--offline` (or `--stream` and `pulse.brain`).
4. Run `benchmarks/run_bench.py` and read `benchmarks/RESULTS.md`, including the difference list.
5. Add one real series from your own run as a case in `benchmarks/cases.py` and run it again.
