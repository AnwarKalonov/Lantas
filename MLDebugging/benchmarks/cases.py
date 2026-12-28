"""Shared synthetic detection scenarios for the Lantas / original-Pulse benchmark.

This module is deliberately plain Python (no imports from either ``pulse`` package) so the
same case data can be fed to our ``pulse.core.detect.DetectionEngine`` and, in a separate
interpreter, to the original ``pulse.pulse_detect.DetectionEngine`` from pulse-env.

Each case is a dict:

    id           short unique name
    histories    {variable name: [values...]}  (what a run would log over time)
    tensor_stats optional {tensor name: {"stats": {...}, "dtype", "device", "shape", ...}}
    expect       check kinds of which ANY one that is raised counts as a detection
    healthy      True for clean runs: any warning/critical raised is a false positive
    notes        one-line description of the injected fault
"""
from __future__ import annotations

import math
import random


def decay(start, end, n):
    step = (end - start) / float(max(1, n - 1))
    return [start + step * i for i in range(n)]


def exp_decay(start, rate, n):
    return [start * math.exp(-rate * i) for i in range(n)]


def noisy_decay(start, rate, n, rel=0.02, seed=1):
    rng = random.Random(seed)
    return [start * math.exp(-rate * i) * (1.0 + rel * (rng.random() * 2 - 1)) for i in range(n)]


def _tensor(stats, dtype="float32", shape=(64, 64), probes=5):
    numel = 1
    for dim in shape:
        numel *= dim
    return {"stats": dict(stats), "history": [dict(stats) for _ in range(probes)],
            "probes": probes, "dtype": dtype, "device": "cpu", "shape": list(shape),
            "numel": numel}


CASES = []


def fault(case_id, histories, expect, notes, tensor_stats=None):
    CASES.append({"id": case_id, "histories": histories, "expect": list(expect),
                  "healthy": False, "notes": notes, "tensor_stats": tensor_stats or {}})


def healthy(case_id, histories, notes, tensor_stats=None):
    CASES.append({"id": case_id, "histories": histories, "expect": [],
                  "healthy": True, "notes": notes, "tensor_stats": tensor_stats or {}})


# --------------------------------------------------------------------------- faults

fault("nonfinite_loss",
      {"loss": decay(1.2, 0.4, 20) + [float("nan")]},
      ["nonfinite"], "loss turns NaN")

fault("nonfinite_metric",
      {"loss": decay(1.2, 0.4, 20), "val_acc": decay(0.3, 0.7, 20) + [float("inf")]},
      ["nonfinite"], "metric turns infinite")

fault("loss_spike",
      {"loss": decay(1.6, 0.5, 40) + [6.0]},
      ["loss_spike"], "one 12x spike above the recent floor")

fault("divergence",
      {"loss": [0.5 * (1.06 ** i) for i in range(30)]},
      ["divergence"], "loss climbing exponentially")

fault("val_divergence",
      {"train_loss": decay(1.0, 0.5, 36), "val_loss": [0.5 * (1.05 ** i) for i in range(36)]},
      ["divergence", "val_drift", "val_regression"], "validation loss climbing away")

fault("plateau",
      {"loss": decay(2.0, 0.5, 10) + [0.5 + 1e-6 * ((i % 3) - 1) for i in range(40)]},
      ["plateau", "stagnation"], "loss stops moving well above zero")

fault("stagnation",
      {"loss": decay(3.0, 0.8, 8) + [0.8 + 2e-4 * ((i % 5) - 2) for i in range(50)]},
      ["stagnation", "plateau"], "loss stalls after a small drop")

fault("never_learned",
      {"loss": [1.0 + 0.002 * (((i * 7) % 5) - 2) for i in range(40)]},
      ["never_learned", "stagnation"], "loss flat from the first reading")

fault("oscillation",
      {"loss": [1.0 + (0.25 if i % 2 else -0.25) for i in range(40)]},
      ["oscillation"], "loss alternates step to step")

fault("overfitting",
      {"train_loss": decay(1.5, 0.3, 60),
       "val_loss": [0.8 + 0.5 * ((i / 59.0) ** 2) for i in range(60)]},
      ["overfitting", "widening_gap", "val_drift"], "train falls while validation rises")

fault("val_drift",
      {"train_loss": decay(1.2, 1.0, 40), "val_loss": decay(0.5, 0.9, 40)},
      ["val_drift", "overfitting", "divergence"], "validation drifts up while train falls")

fault("widening_gap",
      {"train_loss": decay(1.0, 0.3, 30),
       "val_loss": [1.0 + 0.001 * (i % 3) for i in range(30)]},
      ["widening_gap"], "train improves, validation stands still")

fault("identical_series",
      {"loss": [1.5 - 0.02 * i + 0.01 * (i % 3) for i in range(24)],
       "val_loss": [1.5 - 0.02 * i + 0.01 * (i % 3) for i in range(24)]},
      ["identical_series", "mirrored_metric"], "validation loss is a copy of train loss")

fault("chance_level",
      {"loss": [math.log(5) + 0.004 * ((i % 5) - 2) for i in range(40)],
       "num_classes": [5] * 40},
      ["chance_level"], "loss sits at ln(class count) -- predicting the prior")

fault("component_collapse",
      {"kl_loss": [max(0.01, 8.0 * (0.75 ** i)) for i in range(40)],
       "recon_loss": [1.2 - 0.01 * i for i in range(40)],
       "loss": [max(0.01, 8.0 * (0.75 ** i)) + (1.2 - 0.01 * i) for i in range(40)]},
      ["component_collapse"], "KL term collapses to a rounding error share of the objective")

fault("eval_unstable",
      {"train_loss": decay(1.5, 1.0, 40),
       "val_loss": [1.0 + (0.5 if i % 2 else -0.5) for i in range(40)]},
      ["eval_unstable"], "validation bounces far more than training")

fault("group_diverged",
      {"loss_rank0": [1.0] * 30,
       "loss_rank1": [1.0] * 18 + [1.1 + 0.06 * i for i in range(12)]},
      ["group_diverged"], "two shards that agreed start splitting apart")

fault("group_outlier",
      {"expert_0_frac": [0.70] * 30, "expert_1_frac": [0.15] * 30, "expert_2_frac": [0.15] * 30},
      ["group_outlier"], "one expert holds most of the routing")

fault("pair_drift",
      {"loss": decay(2.0, 0.5, 30), "ema_loss": decay(2.0, 1.6, 30)},
      ["pair_drift"], "EMA loss stops tracking the loss it mirrors")

fault("hyperparameter_out_of_range",
      {"adam_eps": [0.05] * 10, "loss": decay(1.0, 0.5, 10)},
      ["hyperparameter_out_of_range"], "Adam epsilon 0.05 swamps the second moment")

fault("hyperparameter_dropout",
      {"dropout": [0.95] * 10, "loss": decay(1.0, 0.5, 10)},
      ["hyperparameter_out_of_range"], "dropout 0.95 removes almost the whole layer")

fault("objective_gamed",
      {"reward": [10.0 + 0.5 * i for i in range(24)],
       "episode_length": [100.0 - 3.0 * i for i in range(24)]},
      ["objective_gamed"], "reward rises while episodes collapse")

fault("periodic",
      {"loss": [1.5 - 0.005 * i + 0.3 * math.sin(2 * math.pi * i / 8.0) for i in range(48)]},
      ["periodic"], "loss repeats a cycle every 8 readings")

fault("quantised",
      {"loss": [1.0 + 0.05 * (((i * 13) % 11) - 5) for i in range(40)]},
      ["quantised"], "loss only lands on multiples of 0.05")

fault("relationship_broken",
      {"loss": [0.5 + 0.01 * i for i in range(12)],
       "perplexity": [0.5 * (value * 2.0) for value in [0.5 + 0.01 * i for i in range(12)]]},
      ["relationship_broken"], "perplexity is not exp(loss)")

fault("tensor_all_zeros",
      {},
      ["tensor_all_zeros"], "a float weight tensor is entirely zero",
      tensor_stats={"layer.weight": _tensor({"std": 0.0, "mean": 0.0, "nan": 0, "inf": 0})})

fault("tensor_norm_explosion",
      {},
      ["tensor_norm_explosion"], "a weight tensor has a standard deviation of 2e6",
      tensor_stats={"layer.weight": _tensor({"std": 2e6, "mean": 12.0, "nan": 0, "inf": 0})})

fault("tensor_nonfinite",
      {},
      ["tensor_nonfinite"], "a tensor holds NaN values",
      tensor_stats={"layer.weight": _tensor({"std": 0.1, "mean": 0.0, "nan": 4, "inf": 0})})

fault("waste_pinned",
      {"padding_frac": [1.0] * 16, "loss": decay(1.0, 0.8, 16)},
      ["waste_pinned"], "padding fraction pinned at 100% every reading")

fault("waste_high",
      {"padding_frac": [0.75] * 16, "loss": decay(1.0, 0.8, 16)},
      ["waste_high"], "75% of every batch is padding, all run")

fault("entropy_collapse",
      {"router_entropy": [3.0 * (0.9 ** i) for i in range(40)]},
      ["entropy_collapse"], "routing entropy collapses")

fault("temperature_collapse",
      {"temperature": decay(1.0, 0.05, 40)},
      ["temperature_collapse"], "learned softmax temperature goes to 0.05")

fault("lr_jump",
      {"lr": [1e-3] * 19 + [1.0], "loss": decay(1.2, 0.5, 20)},
      ["lr_jump"], "learning rate jumps 1000x")

fault("norm_explosion",
      {"grad_norm": [1.0] * 24 + [100.0]},
      ["norm_explosion"], "gradient norm explodes to 100x")

fault("norm_collapse",
      {"grad_norm": [1.0] * 10 + [1e-9] * 10},
      ["norm_collapse"], "gradient norm vanishes to 1e-9")

fault("counter_stalled",
      {"batches_written": [0.0] * 20, "loss": decay(1.5, 0.6, 20)},
      ["counter_stalled"], "counter stuck at zero while training keeps moving")

fault("memory_growth",
      {"gpu_memory": decay(100.0, 400.0, 30)},
      ["memory_growth"], "memory climbs 300%")

fault("throughput_drop",
      {"tokens_per_sec": decay(1000.0, 200.0, 30)},
      ["throughput_drop"], "throughput falls 80%")

fault("metric_not_improving",
      {"loss": decay(2.0, 0.5, 40), "accuracy": [0.55 + 0.0002 * (i % 3) for i in range(40)]},
      ["metric_not_improving"], "loss improves while accuracy sits still")

fault("suspiciously_perfect",
      {"accuracy": [0.3, 0.6, 0.9, 1.0, 1.0, 1.0],
       "loss": decay(1.5, 0.1, 6)},
      ["suspiciously_perfect"], "accuracy reaches 1.0 within six readings")

fault("score_regression",
      {"reward": decay(10.0, 40.0, 20) + decay(40.0, 8.0, 20)[1:]},
      ["score_regression"], "reward peaks and gives back most of the gain")

fault("roc_overfitting",
      {"train_loss": exp_decay(1.6, 0.03, 70),
       "val_loss": [0.9 + 0.006 * i for i in range(70)]},
      ["overfitting", "widening_gap"], "long run where validation slowly rises")

# --------------------------------------------------------------------------- healthy

healthy("clean_decay", {"loss": exp_decay(2.0, 0.04, 80)},
        "smooth exponential decay")

healthy("noisy_decay", {"loss": noisy_decay(2.0, 0.03, 100, rel=0.03, seed=7)},
        "noisy but steady decay")

healthy("train_val_mild_gap",
        {"train_loss": exp_decay(2.0, 0.035, 80),
         "val_loss": [1.25 * v + 0.12 for v in exp_decay(2.0, 0.035, 80)]},
        "train and validation both fall, constant mild gap")

_rng_conv = random.Random(3)
healthy("converged_ceiling",
        {"loss": decay(2.0, 0.05, 40) + [0.05 * (1.0 + 0.01 * (_rng_conv.random() * 2 - 1)) for _ in range(25)],
         "val_accuracy": [0.992] * 65},
        "loss converges to 0.05 and validation accuracy settles at 0.992")

healthy("healthy_metric",
        {"loss": exp_decay(2.0, 0.04, 60),
         "accuracy": [0.4 + 0.45 * (1 - math.exp(-0.06 * i)) for i in range(60)]},
        "loss and accuracy both improve")

healthy("healthy_shards",
        {"loss_rank0": [v * 1.002 for v in exp_decay(1.5, 0.04, 40)],
         "loss_rank1": [v * 0.998 for v in exp_decay(1.5, 0.04, 40)]},
        "two shards agree within 0.4%")

healthy("healthy_ema",
        {"loss": [v + 0.1 for v in exp_decay(2.0, 0.03, 40)],
         "ema_loss": exp_decay(2.0, 0.03, 40)},
        "EMA tracks the loss within 10%")

healthy("healthy_perplexity",
        {"loss": [1.2 - 0.02 * i for i in range(20)],
         "perplexity": [math.exp(1.2 - 0.02 * i) for i in range(20)]},
        "perplexity equals exp(loss) as the loss falls")

healthy("healthy_warmup",
        {"lr": [1e-5 * (3.0 ** i) for i in range(6)] + [1e-3 * (0.97 ** i) for i in range(30)],
         "loss": exp_decay(1.8, 0.04, 36)},
        "learning rate warms up then decays")

healthy("healthy_tensors",
        {"loss": exp_decay(2.0, 0.04, 30)},
        "ordinary float weights and all-zero integer labels",
        tensor_stats={"layer.weight": _tensor({"std": 0.05, "mean": 0.0, "nan": 0, "inf": 0}),
                      "labels": _tensor({"std": 0.0, "mean": 0.0, "nan": 0, "inf": 0},
                                        dtype="int64", shape=(32,))})

healthy("healthy_waste_low",
        {"padding_frac": [0.1 + 0.005 * ((i % 3) - 1) for i in range(20)],
         "loss": exp_decay(1.5, 0.04, 20)},
        "10% padding, constant")

healthy("healthy_adam_eps",
        {"adam_eps": [1e-8] * 10, "dropout": [0.1] * 10, "loss": decay(1.0, 0.5, 10)},
        "sane optimizer epsilon and dropout")

healthy("healthy_grad_norm",
        {"grad_norm": [1.0 + 0.05 * ((i % 5) - 2) for i in range(30)],
         "loss": exp_decay(1.5, 0.04, 30)},
        "gradient norm stable around 1.0")

healthy("healthy_reward",
        {"reward": [10.0 + 0.2 * i for i in range(24)],
         "episode_length": [100.0 + 0.5 * ((i % 4) - 2) for i in range(24)]},
        "reward rises and episodes stay long")

healthy("healthy_padding_mix",
        {"padding_frac": [0.2 + 0.05 * math.sin(i * 0.7) for i in range(24)],
         "loss": exp_decay(1.5, 0.04, 24)},
        "padding share oscillates mildly around 20%")

healthy("healthy_class_count_learning",
        {"loss": decay(2.0, 0.4, 40), "num_classes": [5] * 40},
        "loss learns well below ln(5)")

if __name__ == "__main__":
    print(len(CASES), "cases:", sum(1 for c in CASES if not c["healthy"]), "fault,",
          sum(1 for c in CASES if c["healthy"]), "healthy")
    for case in CASES:
        print(" ", case["id"], "->", case["expect"] or ["<clean>"])
