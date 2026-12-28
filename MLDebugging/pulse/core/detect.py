"""Deterministic detection: findings as data, never as prose.

Feed ``DetectionEngine.update({name: [values...]})`` whenever new readings arrive.
It returns the findings that changed state this round:

    {"raised": [Finding, ...], "cleared": [Finding, ...]}

Design rules (learned from the first version):

* A finding keys on ``(check, variable)``. Numbers live in fields, not in the key,
  so "spiked to 4.12" and "spiked to 4.13" are the same finding, not two.
* A finding clears when its condition goes away and can fire again afterwards.
* Most checks need ``confirmations`` consecutive evaluations before they raise;
  only the ones where waiting is itself the damage (NaN, a loss spike, an LR jump)
  raise on the first reading.
* A check that raises must never take the others down with it. Every check runs
  guarded; arithmetic overflows exactly when a run is blowing up, which is the
  worst time to go silent.
* The engine works on histories, whatever their origin: locals sampled from a
  script, callback logs from Keras, or values passed to ``pulse.track``.
"""
from __future__ import annotations

import math
import re
import struct
import time
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

CRITICAL = "critical"
WARNING = "warning"
INFO = "info"

_SEVERITY_ORDER = {CRITICAL: 0, WARNING: 1, INFO: 2}

# How much history a check ever looks at. Detection is about what the run is doing
# now, from a recent window or early-versus-late halves of one.
ANALYSIS_WINDOW = 1500

# Checks that skip the confirmation wait: waiting is the damage, or the event is
# transient and would be over by the next reading.
_IMMEDIATE_CHECKS = frozenset({
    "nonfinite", "tensor_nonfinite", "lr_jump", "loss_spike",
    "tensor_dtype_change", "tensor_device_change",
})

# ----------------------------------------------------------------------------- name roles

LOSS_NAME_HINTS = ("loss", "cost", "nll", "cross_entropy", "crossentropy", "objective", "err",
                   "kl", "kld", "divergence", "ppl", "perplexity", "mse", "mae", "rmse")
METRIC_NAME_HINTS = ("acc", "accuracy", "f1", "auc", "auroc", "auprc", "precision", "recall",
                     "iou", "dice", "bleu", "rouge", "map", "mrr", "r2", "score")
_TOKEN_METRIC_HINTS = frozenset({"acc", "f1", "auc", "auroc", "auprc", "iou", "miou", "dice", "map",
                                 "mrr", "r2"})
_COEFFICIENT_TOKENS = frozenset({"weight", "beta", "coef", "coeff", "anneal", "scale", "count"})
NORM_NAME_HINTS = ("grad_norm", "gradnorm", "grad_scale", "weight_norm", "param_norm",
                   "update_norm", "momentum_norm", "_norm", "logit_max", "logit_norm",
                   "activation_norm", "emb_norm")
LR_NAME_HINTS = ("lr", "learning_rate", "learningrate", "step_size")
MOVING_TARGET_HINTS = ("policy_loss", "value_loss", "actor_loss", "critic_loss", "q_loss",
                       "qf_loss", "td_error", "entropy_loss", "g_loss", "d_loss", "gen_loss",
                       "disc_loss", "generator_loss", "discriminator_loss", "adversarial",
                       "vf_loss", "v_loss", "pg_loss", "policy_gradient_loss",
                       "value_function_loss")
_GAN_NETWORK_TOKENS = frozenset({"g", "d", "gen", "disc", "generator", "discriminator"})
_GAN_OBJECTIVE_TOKENS = frozenset({"loss", "err", "error"})
TIME_NAME_HINTS = ("step_time", "batch_time", "iter_time", "epoch_time", "elapsed_per",
                   "sec_per_step", "secs_per_step", "ms_per_batch", "ms_per_step", "time_per")
VAL_PREFIXES = ("val", "valid", "validation", "test", "eval", "evaluation", "dev")
SCORE_NAME_HINTS = ("reward", "return", "win_rate", "success_rate", "pass_rate", "bleu",
                    "rouge", "meteor", "ndcg", "map@", "mrr", "score", "hit_rate")
ENTROPY_NAME_HINTS = ("entropy", "perplexity_of_router", "router_prob_std", "diversity")
WASTE_NAME_HINTS = ("oov", "unk_rate", "padding_frac", "pad_frac", "dropped", "truncat",
                    "clip_fraction", "clipped_frac", "skip_rate", "overflow", "collision",
                    "retry", "timeout_rate", "miss_rate", "invalid_frac", "reject")
UTILISATION_NAME_HINTS = ("util", "occupancy", "efficiency", "mfu", "hfu", "sm_active")
THROUGHPUT_NAME_HINTS = ("per_sec", "per_second", "_persec", "throughput", "samples_s",
                         "tokens_s", "it_s", "ips", "qps", "fps", "steps_s")
_TOKEN_THROUGHPUT_HINTS = ("it_s", "ips", "qps", "fps")
MEMORY_NAME_HINTS = ("mem_", "memory", "vram", "rss", "allocated", "reserved", "heap")
COUNTER_NAME_HINTS = ("_written", "_saved", "_count", "num_saved", "checkpoints",
                      "files_written", "_committed")
HARDWARE_TEMP_HINTS = ("gpu_temp", "temp_c", "_temp_", "temperature_c", "tempc")
CLOCK_NAME_HINTS = ("clock", "_mhz", "sm_clock", "freq_mhz")
SOFT_TEMPERATURE_HINTS = ("temperature", "logit_scale", "tau")
CLASS_COUNT_HINTS = ("num_classes", "n_classes", "vocab_size", "num_labels", "n_labels")


def _lower(name: str) -> str:
    return (name or "").lower()


def _tokens(name: str) -> List[str]:
    """The words a name is made of: val_loss -> [val, loss], valLoss -> [val, loss]."""
    split = re.sub(r"([a-z0-9])([A-Z][a-z])", r"\1_\2", name or "")
    return [token for token in re.split(r"[^a-z0-9]+", split.lower()) if token]


def _has_token(name: str, hints: Iterable[str]) -> bool:
    hints = set(hints)
    return any(token in hints or token.rstrip("0123456789") in hints for token in _tokens(name))


def _looks_like_kl_diagnostic(name: str) -> bool:
    tokens = _tokens(name)
    if {"loss", "term", "cost"} & set(tokens):
        return False
    if any(token.startswith("approxkl") for token in tokens) or {"approx", "kl"} <= set(tokens):
        return True
    return "kl" in tokens and bool({"objective", "ref", "reference", "policy", "ppo", "rlhf"} & set(tokens))


def looks_like_loss(name: str) -> bool:
    low = _lower(name)
    if not any(hint in low for hint in LOSS_NAME_HINTS):
        return False
    tokens = _tokens(name)
    if any(token in _COEFFICIENT_TOKENS for token in tokens) or _looks_like_kl_diagnostic(name):
        return False
    if len(tokens) > 1 and tokens[0] == "objective":
        return looks_like_loss("_".join(tokens[1:]))
    return True


def looks_like_metric(name: str) -> bool:
    low = _lower(name)
    matched = (any(hint in low for hint in METRIC_NAME_HINTS if hint not in _TOKEN_METRIC_HINTS)
               or _has_token(name, _TOKEN_METRIC_HINTS))
    return matched and not looks_like_loss(name)


def looks_like_norm(name: str) -> bool:
    low = _lower(name).replace("-", "_")
    return any(hint in low for hint in NORM_NAME_HINTS)


def looks_like_lr(name: str) -> bool:
    low = re.sub(r"[-/.]", "_", _lower(name))
    return low in LR_NAME_HINTS or any(low.endswith("_" + hint) or low.startswith(hint + "_")
                                       for hint in LR_NAME_HINTS)


def looks_like_moving_target(name: str) -> bool:
    tokens = [token.rstrip("0123456789") or token for token in _tokens(name)]
    for hint in MOVING_TARGET_HINTS:
        words = hint.split("_")
        if any(tokens[i:i + len(words)] == words for i in range(len(tokens) - len(words) + 1)):
            return True
    for token in tokens:
        for objective in _GAN_OBJECTIVE_TOKENS:
            if token.startswith(objective) and token[len(objective):] in _GAN_NETWORK_TOKENS:
                return True
    return any({a, b} & _GAN_NETWORK_TOKENS and {a, b} & _GAN_OBJECTIVE_TOKENS
               and {a, b} <= (_GAN_NETWORK_TOKENS | _GAN_OBJECTIVE_TOKENS)
               for a, b in zip(tokens, tokens[1:]))


def looks_like_step_time(name: str) -> bool:
    low = _lower(name).replace("-", "_")
    return any(hint in low for hint in TIME_NAME_HINTS)


def _has(name: str, hints: Iterable[str]) -> bool:
    lowered = _lower(name)
    return any(hint in lowered for hint in hints)


def looks_like_score(name: str) -> bool:
    if {"chosen", "rejected"} & set(_tokens(name)):
        return False
    return looks_like_metric(name) or _has(name, SCORE_NAME_HINTS)


def looks_like_entropy(name: str) -> bool:
    if "cross" in _lower(name) or "loss" in _tokens(name):
        return False
    return _has(name, ENTROPY_NAME_HINTS)


def looks_like_waste(name: str) -> bool:
    return _has(name, WASTE_NAME_HINTS)


def looks_like_utilisation(name: str) -> bool:
    return _has(name, UTILISATION_NAME_HINTS)


def looks_like_throughput(name: str) -> bool:
    padded = "_" + "_".join(_tokens(name)) + "_"
    if any(f"_{hint}_" in padded for hint in _TOKEN_THROUGHPUT_HINTS):
        return True
    return _has(name, tuple(h for h in THROUGHPUT_NAME_HINTS if h not in _TOKEN_THROUGHPUT_HINTS))


def looks_like_memory(name: str) -> bool:
    return _has(name, MEMORY_NAME_HINTS)


def looks_like_counter(name: str) -> bool:
    return _has(name, COUNTER_NAME_HINTS)


def looks_like_hardware_temp(name: str) -> bool:
    return _has(name, HARDWARE_TEMP_HINTS)


def looks_like_clock(name: str) -> bool:
    return _has(name, CLOCK_NAME_HINTS)


def looks_like_soft_temperature(name: str) -> bool:
    return _has(name, SOFT_TEMPERATURE_HINTS) and not looks_like_hardware_temp(name)


def looks_like_class_count(name: str) -> bool:
    return _has(name, CLASS_COUNT_HINTS)


def is_validation(name: str) -> bool:
    return any(token in VAL_PREFIXES for token in _tokens(name))


def records_every_tick(name: str) -> bool:
    """Counters, learning rates and configured constants: every tick they are sampled on
    which the run moved on is a reading, even when the object was not reassigned."""
    if looks_like_loss(name) or looks_like_metric(name):
        return False
    if looks_like_counter(name) or looks_like_lr(name) or looks_like_class_count(name):
        return True
    padded = "_" + re.sub(r"[^a-z0-9]+", "_", _lower(name)).strip("_") + "_"
    keys = tuple(DetectionEngine.SANE_CONFIG_KEYS) + tuple(DetectionEngine.SANE_RANGES)
    return any(f"_{key}_" in padded for key in keys)


# ----------------------------------------------------------------------------- thresholds

SENSITIVITY_PRESETS = {
    "loosest": 0.0, "quiet": 0.0,
    "loose": 0.2,
    "default": 0.3,
    "medium": 0.5, "normal": 0.5,
    "tight": 0.75,
    "tightest": 1.0, "twitchy": 1.0,
}


def parse_sensitivity(value: Any, default: float = 0.3) -> float:
    if isinstance(value, bool) or value is None:
        return default
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        text = str(value).strip().lower()
        if text in SENSITIVITY_PRESETS:
            return SENSITIVITY_PRESETS[text]
        try:
            number = float(text)
        except ValueError:
            return default
    return min(1.0, max(0.0, number)) if math.isfinite(number) else default


def thresholds(sensitivity: float) -> Dict[str, float]:
    """Turn the single 0..1 dial into the numbers the checks compare against."""
    s = min(1.0, max(0.0, float(sensitivity)))
    return {
        "explosion_multiplier": 8.0 - 5.5 * s,          # 8x at 0, 2.5x at 1
        "plateau_range_frac": 10 ** (-5 + 3 * s),
        "oscillation_flip_threshold": round(15 - 9 * s),
        "oscillation_delta_frac": 0.10 - 0.08 * s,
        "oscillation_correlation": -0.60 + 0.25 * s,
        "stagnation_frac": 0.003 + 0.077 * s,
        "stagnation_window": max(10, round(500 - 350 * s)),
        "lr_jump_ratio": 20.0 - 12.0 * s,
        "never_learned_ratio": 0.995 - 0.03 * s,
        "divergence_val_frac": max(0.05, 0.003 + 0.077 * s),
        "divergence_train_frac": 0.02,
        "perfect_metric": 0.999,
        "vanishing_norm": 1e-8,
        "score_drop_frac": 0.10 - 0.075 * s,
        "entropy_collapse_frac": 0.10 + 0.15 * s,
        "waste_fraction": 0.50 - 0.35 * s,
        "utilisation_floor": 0.50 + 0.30 * s,
        "throughput_drop_frac": 0.50 + 0.30 * s,
        "memory_growth_frac": 1.50 - 1.10 * s,
        "counter_stall_readings": round(20 - 12 * s),
        "group_spread_frac": 0.30 - 0.22 * s,
        "pair_drift_ratio": 5.0 - 3.5 * s,
        "identical_tolerance": 1e-9,
        "relation_tolerance": 0.10 - 0.07 * s,       # perplexity vs exp(loss), etc.
        "component_share_floor": 0.15 - 0.08 * s,    # share of the objective a term has left
    }


# ----------------------------------------------------------------------------- hypotheses

CHECK_TITLES = {
    "nonfinite": "Non-finite value",
    "loss_spike": "Loss spike",
    "divergence": "Diverging loss",
    "plateau": "Loss plateau",
    "stagnation": "Stalled training",
    "oscillation": "Oscillating loss",
    "frozen": "Frozen value",
    "repeating": "Repeating values",
    "never_learned": "Not learning",
    "progress_lost": "Progress lost",
    "val_regression": "Validation regression",
    "val_drift": "Validation drift",
    "overfitting": "Overfitting",
    "metric_not_improving": "Loss improves, metric does not",
    "suspiciously_perfect": "Suspiciously perfect score",
    "metric_stagnation": "Metric stagnant",
    "score_regression": "Score regression",
    "entropy_collapse": "Entropy collapse",
    "temperature_collapse": "Temperature collapse",
    "waste_high": "Work thrown away",
    "waste_rising": "Waste rising",
    "utilisation_drop": "Hardware under-used",
    "throughput_drop": "Throughput drop",
    "throughput_stopped": "Throughput stalled",
    "memory_growth": "Memory leak",
    "counter_stalled": "Counter stalled",
    "thermal_risk": "Thermal throttling risk",
    "clock_throttled": "Clock throttled",
    "imbalance_growing": "Growing imbalance",
    "norm_explosion": "Exploding gradients",
    "norm_collapse": "Vanishing gradients",
    "norm_growth": "Weights growing",
    "lr_jump": "Learning-rate jump",
    "slowing_down": "Steps slowing down",
    "tensor_nonfinite": "Non-finite tensor",
    "tensor_dtype_change": "Tensor dtype changed",
    "tensor_device_change": "Tensor device changed",
    "dead_activation": "Dead layer",
    "activation_explosion": "Activation explosion",
    "vanishing_gradient": "Vanishing layer gradient",
    "exploding_gradient": "Exploding layer gradient",
    "crash": "Run crashed",
    "mirrored_metric": "Validation mirrors training",
    "chance_level": "Loss stuck at chance level",
    "component_collapse": "Loss term collapsed",
    "eval_unstable": "Validation too noisy",
    "group_diverged": "Shards diverged",
    "group_outlier": "One shard out of step",
    "hyperparameter_out_of_range": "Hyperparameter out of range",
    "identical_series": "Validation equals training",
    "objective_gamed": "Score gamed",
    "pair_drift": "Two tracked series drifted apart",
    "periodic": "Periodic pattern",
    "quantised": "Values rounded to a grid",
    "relationship_broken": "Related values disagree",
    "tensor_all_zeros": "Tensor is all zeros",
    "tensor_norm_explosion": "Tensor values exploded",
    "time_sink": "One line holds most of the time",
    "waste_pinned": "Waste pinned at its ceiling",
    "widening_gap": "Train/validation gap widening",
}

CAUSES: Dict[str, Dict[str, List[str]]] = {
    "nonfinite": {
        "causes": ["Learning rate too high (weights or activations overflow)", "log(0) or division by zero in the loss",
                   "fp16/AMP overflow", "NaN or inf in the input data"],
        "fixes": ["Lower the learning rate 3-10x", "Add gradient clipping (clip_grad_norm_ = 1.0)",
                  "Guard the loss with a small epsilon (log(x + 1e-8))", "Check the data for NaN and normalize inputs",
                  "If using AMP, check the GradScaler is stepping and unscaling"],
    },
    "loss_spike": {
        "causes": ["Learning rate too high or a warmup that is too short", "One bad or unnormalized batch",
                   "No gradient clipping", "A scheduler jump"],
        "fixes": ["Clip gradients", "Lower the learning rate or lengthen warmup", "Inspect the batch at the reported step",
                  "Log grad_norm each step to see the jump before the loss"],
    },
    "divergence": {
        "causes": ["Learning rate too high for this model/batch size", "Optimizer/loss mismatch",
                   "Targets or inputs at the wrong scale"],
        "fixes": ["Reduce the learning rate and add warmup", "Add gradient clipping",
                  "Verify the loss is computed on the logits the model produces", "Standardize inputs and check target ranges"],
    },
    "plateau": {
        "causes": ["Learning rate decayed too far", "Model capacity too small for the task",
                   "Loss is at the floor of a degenerate solution (e.g. one-class labels)"],
        "fixes": ["Raise the learning rate or use a schedule with restarts", "Check the labels and what the loss can reach",
                  "Increase model capacity or train longer with more data"],
    },
    "stagnation": {
        "causes": ["Learning rate too low or decayed to near zero", "Model has converged to a floor far above a good loss",
                   "Labels are degenerate or mismatched with inputs", "Gradients are not reaching most parameters"],
        "fixes": ["Inspect labels: are they shuffled, constant, or offset?", "Check the learning rate and gradient norms",
                  "Verify the model can overfit one small batch"],
    },
    "oscillation": {
        "causes": ["Learning rate too high: the step overshoots the minimum each time", "Batch size too small / noisy gradients"],
        "fixes": ["Lower the learning rate", "Add a learning-rate warmup or decay", "Increase batch size or gradient accumulation"],
    },
    "frozen": {
        "causes": ["optimizer.step() is missing or never reached", "Loss or tensor is detached / computed under no_grad",
                   "A stale variable is logged (val_loss = train_loss reused each epoch)"],
        "fixes": ["Confirm optimizer.step() runs each step", "Check requires_grad and the computation graph",
                  "Recompute the logged value from a fresh forward pass"],
    },
    "repeating": {
        "causes": ["The same batch is fed every step (iterator recreated or reused)", "Cached data or data loader not advancing",
                   "A deterministic metric on a small eval set"],
        "fixes": ["Check the data loader loop and shuffling", "Make sure the iterator advances across epochs"],
    },
    "never_learned": {
        "causes": ["Labels are not aligned with inputs (shuffled, offset, or permuted)", "Learning rate far too small or zero",
                   "Wrong loss for the task (e.g. CrossEntropy on probabilities)", "Gradients do not flow (detached tensor, frozen layers)",
                   "Inputs are not normalized"],
        "fixes": ["Verify the data pipeline: print inputs, labels and predictions for one batch",
                  "Try to overfit a single small batch; if that fails the bug is in the wiring or labels",
                  "Check the learning rate and gradient norms", "Check the loss expects logits vs probabilities"],
    },
    "progress_lost": {
        "causes": ["Resume dropped optimizer state or LR schedule", "Learning rate jumped and blew the weights out",
                   "A bad batch or curriculum change pushed the loss up permanently"],
        "fixes": ["Check resume/checkpoint loading (optimizer, scheduler, step)", "Inspect the step where the regression began",
                  "Lower the learning rate and load the best checkpoint"],
    },
    "val_regression": {
        "causes": ["Overfitting: validation loss rises while training loss falls", "Learning rate too high late in training",
                   "Train and validation data differ (leak, skew, or augmentation applied to one split only)"],
        "fixes": ["Add regularization (weight decay, dropout), augmentation or early stopping",
                  "Lower the learning rate / add decay", "Check that validation uses the same preprocessing"],
    },
    "val_drift": {
        "causes": ["Overfitting", "Validation split is small or differs from the training distribution"],
        "fixes": ["Use early stopping on validation loss", "Check split preprocessing and regularization"],
    },
    "overfitting": {
        "causes": ["Model memorizes the training set (too much capacity, too little data or regularization)",
                   "Validation split leaks training data or differs in preprocessing"],
        "fixes": ["Add weight decay, dropout or augmentation", "Use early stopping / keep the best checkpoint",
                  "Grow the dataset or reduce model size", "Check that preprocessing matches across splits"],
    },
    "metric_not_improving": {
        "causes": ["Labels and inputs are mismatched (shuffled, offset, permuted)", "Metric computed on the wrong axis or slice",
                   "Metric compares wrong arguments (e.g. argmax dim=0, stale predictions)", "Loss is being optimized on a proxy that does not help the metric"],
        "fixes": ["Print one batch of inputs, labels and predictions and read them",
                  "Check argmax dimension and label encoding (class index vs one-hot)",
                  "Evaluate the metric on a fresh forward pass in eval mode"],
    },
    "suspiciously_perfect": {
        "causes": ["Labels leak into the inputs or features", "All labels are one class (degenerate data pipeline)",
                   "Metric compares predictions against themselves or evaluates on training data"],
        "fixes": ["Inspect label distribution per class", "Check the train/validation split for leakage",
                  "Verify the metric receives labels and predictions in the right order"],
    },
    "metric_stagnation": {
        "causes": ["Task metric does not track the loss", "Learning rate too low", "Metric at its ceiling"],
        "fixes": ["Compare with the loss curve", "Check the metric implementation"],
    },
    "score_regression": {
        "causes": ["Overfitting or instability", "Evaluation metric computed differently over time", "Learning rate too high"],
        "fixes": ["Keep the best checkpoint / early stop", "Check the evaluation path", "Lower the learning rate"],
    },
    "entropy_collapse": {
        "causes": ["Router/attention collapsed onto one choice", "Missing load-balancing or entropy regularization",
                   "Temperature too low"],
        "fixes": ["Add a load-balancing/entropy term", "Check the temperature or logit scale", "Lower the learning rate"],
    },
    "temperature_collapse": {
        "causes": ["A learned temperature or logit scale drifted to an extreme", "No clamp on the parameter"],
        "fixes": ["Clamp or initialize the temperature/scale properly (e.g. log-parameterized, bounded)", "Lower its learning rate"],
    },
    "waste_high": {
        "causes": ["Padding is not packed or truncated", "Tokens dropped by OOV/overflow", "Batch construction bug"],
        "fixes": ["Pack sequences or truncate to the model's max length", "Check tokenizer vocabulary and truncation"],
    },
    "waste_rising": {
        "causes": ["Sequences getting longer or truncation kicking in", "OOV rate climbing"],
        "fixes": ["Check data ordering and truncation policy"],
    },
    "utilisation_drop": {
        "causes": ["Data loader bottleneck (too few workers, slow preprocessing)", "CPU-GPU syncs inside the step", "Growing batches or sequence length"],
        "fixes": ["Increase DataLoader workers / preload data", "Move preprocessing off the critical path", "Profile the step"],
    },
    "throughput_drop": {
        "causes": ["Data loading or host transfer bottleneck", "Memory pressure / swapping", "Growing sequence lengths"],
        "fixes": ["Profile the step time", "Check memory growth", "Use more workers or pinned memory"],
    },
    "throughput_stopped": {
        "causes": ["Run is stalled on IO, a lock, or a dead worker"],
        "fixes": ["Inspect the process stack and logs"],
    },
    "memory_growth": {
        "causes": ["Loss tensors appended without .item()/.detach() keep the autograd graph alive",
                   "Caches or lists growing every step", "Validation without torch.no_grad()"],
        "fixes": ["Log floats: loss.item()", "Clear per-step lists", "Wrap evaluation in no_grad()/inference_mode()"],
    },
    "counter_stalled": {
        "causes": ["Checkpointing/saving stopped being reached", "A condition that never becomes true"],
        "fixes": ["Check the checkpoint/save condition and error handling"],
    },
    "thermal_risk": {
        "causes": ["GPU overheating: insufficient cooling or power limit"],
        "fixes": ["Improve cooling / cap power", "Reduce batch size or utilization"],
    },
    "clock_throttled": {
        "causes": ["Thermal or power throttling", "Another process competing for the GPU"],
        "fixes": ["Check GPU temperature and other processes"],
    },
    "imbalance_growing": {
        "causes": ["One class/shard/rank running away from the others", "Load-balancing loss missing or too weak"],
        "fixes": ["Inspect per-class or per-rank losses", "Add or strengthen a balancing term"],
    },
    "norm_explosion": {
        "causes": ["Exploding gradients: learning rate too high or no clipping", "Poor initialization", "Unnormalized inputs"],
        "fixes": ["Clip gradients (clip_grad_norm_)", "Lower the learning rate", "Check initialization and input scaling"],
    },
    "norm_collapse": {
        "causes": ["Vanishing gradients: deep/saturated network (sigmoid/tanh), no normalization or residuals",
                   "Dead ReLUs", "Learning rate too small", "Initialization too small"],
        "fixes": ["Use ReLU/GELU and residual connections or normalization", "Check the initialization",
                  "Raise the learning rate slightly; log per-layer gradient norms"],
    },
    "norm_growth": {
        "causes": ["Weights growing steadily: missing weight decay", "Learning rate too high", "Gradient clipping missing"],
        "fixes": ["Add weight decay (AdamW)", "Lower the learning rate", "Clip gradients"],
    },
    "lr_jump": {
        "causes": ["Scheduler misconfigured or stepped wrongly", "Warmup missing", "Resume restored the wrong scheduler state"],
        "fixes": ["Inspect scheduler.step() placement and configuration", "Ignore if this is an intentional warm restart"],
    },
    "slowing_down": {
        "causes": ["Something accumulating each step (memory, lists, graph)", "Increasing sequence length / data size",
                   "Growing synchronization overhead"],
        "fixes": ["Look for lists that grow every step", "Check memory growth", "Profile the step"],
    },
    "tensor_nonfinite": {
        "causes": ["Exploding activations/gradients from too high a learning rate", "Division by zero / log(0)",
                   "fp16 overflow", "Bad input data"],
        "fixes": ["Lower the learning rate and clip gradients", "Check AMP/GradScaler", "Inspect the layer's inputs"],
    },
    "tensor_dtype_change": {
        "causes": ["Mixed precision cast happened mid-run", "A layer or loss returned a different dtype"],
        "fixes": ["Make casts explicit and consistent"],
    },
    "tensor_device_change": {
        "causes": ["A tensor was moved between devices mid-run", "Model partially on CPU"],
        "fixes": ["Move the whole model and batch to one device explicitly"],
    },
    "dead_activation": {
        "causes": ["Dead units: ReLU collapsed to zero after a too-large update", "Learning rate too high killed this layer",
                   "Bad initialization or unnormalized inputs", "Layer is frozen or its weights are zero"],
        "fixes": ["Lower the learning rate", "Use LeakyReLU/GELU or add normalization", "Check initialization and whether the layer trains"],
    },
    "activation_explosion": {
        "causes": ["Activations growing without bound: weights exploding", "Missing normalization / residual scaling", "Learning rate too high"],
        "fixes": ["Lower the learning rate and clip gradients", "Add normalization/residual scaling"],
    },
    "vanishing_gradient": {
        "causes": ["Vanishing gradients in this layer (saturated activation, long path without residuals/normalization)",
                   "Learning rate too small", "Layer effectively disconnected from the loss"],
        "fixes": ["Add residual connections / normalization", "Use ReLU/GELU instead of sigmoid/tanh", "Check this layer is on the path to the loss"],
    },
    "exploding_gradient": {
        "causes": ["Exploding gradients through this layer", "Learning rate too high", "Bad initialization"],
        "fixes": ["Clip gradients", "Lower the learning rate", "Check initialization"],
    },
    "crash": {
        "causes": [],
        "fixes": ["Read the traceback, fix the failing line, then re-run to verify"],
    },
    "mirrored_metric": {
        "causes": ["A stale assignment like val_loss = train_loss (the validation pass is skipped or its result discarded)",
                   "The validation function returns the training value",
                   "Validation is accidentally run on the training batch"],
        "fixes": ["Compute the validation metric from a fresh forward pass on the validation set",
                  "Call model.eval() before validation and model.train() after",
                  "Check you are not validating on the training loader"],
    },
    "chance_level": {
        "causes": ["Labels are shuffled, random, or do not match the inputs",
                   "The tokenizer or label map does not match the output layer",
                   "The model is predicting the class prior and ignoring the inputs"],
        "fixes": ["Check the label pipeline: print inputs, labels and predictions for one batch",
                  "Overfit one small batch; if the loss stays at ln(classes) the wiring or labels are wrong",
                  "Verify the loss expects logits and the label range matches the number of classes"],
    },
    "component_collapse": {
        "causes": ["One term of a composite loss (for example a KL or auxiliary term) has stopped contributing",
                   "The weight on that term is zero, or its gradient is detached",
                   "The total is now improving only on the terms that remain"],
        "fixes": ["Check the weight and gradient path of the collapsed term",
                  "Inspect each loss term separately instead of only the total",
                  "If the term is meant to be off, remove it from the objective"],
    },
    "eval_unstable": {
        "causes": ["The evaluation set is too small to measure anything",
                   "The model is still in training mode during evaluation (dropout or batch norm still active)",
                   "Validation is computed on different or changing data each time"],
        "fixes": ["Call model.eval() before validation and model.train() after",
                  "Use a larger or fixed validation set", "Wrap evaluation in torch.no_grad()"],
    },
    "group_diverged": {
        "causes": ["Ranks, shards or workers stopped agreeing: a missed all-reduce or a separate copy of the model",
                   "Different data or a different schedule on each worker",
                   "One worker is using stale weights"],
        "fixes": ["Check the distributed synchronisation step and the gradient all-reduce",
                  "Compare the data loader and seed on each rank", "Log each rank's learning rate and batch count"],
    },
    "group_outlier": {
        "causes": ["One worker is slower and holds the others at a barrier",
                   "One expert or shard receives most of the traffic",
                   "A worker has different data, a different device or a stale model"],
        "fixes": ["Inspect the slow or odd worker's timings and data",
                  "Add or strengthen a load-balancing term", "Check that every worker loads the same checkpoint"],
    },
    "hyperparameter_out_of_range": {
        "causes": ["A configured value is outside the range it works in",
                   "A unit mix-up (for example a rate stored as a percent)",
                   "A default was left in place for a different optimizer or model"],
        "fixes": ["Set the value inside its working range",
                  "Check the units and how the value is passed to the library",
                  "For an optimizer epsilon use 1e-8 (Adam) rather than 1e-4 or larger"],
    },
    "identical_series": {
        "causes": ["Validation is computed on the training data",
                   "A stale assignment like val_loss = train_loss",
                   "The validation function returns the training value"],
        "fixes": ["Run validation on the validation loader, not the training loader",
                  "Recompute the validation metric from a fresh pass in eval mode",
                  "Check the split indices and preprocessing"],
    },
    "objective_gamed": {
        "causes": ["The policy or model found a way to raise the score without doing the task",
                   "A reward or score is mis-specified or can be exploited",
                   "A companion measure (episode length, coverage) is collapsing"],
        "fixes": ["Inspect a few episodes or examples that score highly",
                  "Tighten the reward or score definition", "Track a held-out task metric alongside the score"],
    },
    "pair_drift": {
        "causes": ["Two values that should track each other (for example weights and their EMA) have come apart",
                   "One path is updated and the other is not (a missing copy or momentum update)",
                   "A learning rate or schedule change affected only one of them"],
        "fixes": ["Check the update rule for the shadow or EMA copy",
                  "Confirm both values come from the same model and step", "Log both series with the same frequency"],
    },
    "periodic": {
        "causes": ["Training data is sorted by class and never shuffled, so the order repeats every epoch",
                   "A small fixed set of batches is repeated",
                   "The sampling rhythm produces a cycle of its own"],
        "fixes": ["Shuffle the training data every epoch",
                  "Check that the data loader keeps advancing",
                  "If the cycle matches the sampling interval, it is the logger, not the data"],
    },
    "quantised": {
        "causes": ["The value is stored or accumulated in fp16 or another low-precision type",
                   "A metric is rounded or averaged in an integer dtype",
                   "Small improvements are below the precision of the logged number"],
        "fixes": ["Accumulate the loss and metric in float32 or float64",
                  "Log the value with more precision", "Check for an explicit round() or cast in the logging path"],
    },
    "relationship_broken": {
        "causes": ["A value is not computed from the one it is supposed to follow (for example perplexity is not exp(loss))",
                   "One of the two is computed on a different split or with a different base",
                   "A stale or cached value is being logged for one of them"],
        "fixes": ["Recompute both values from the same logits and split",
                  "Check the formula (exp(loss) uses the natural exponential)",
                  "Check that neither value is a leftover from an earlier step"],
    },
    "tensor_all_zeros": {
        "causes": ["A layer or parameter was never initialised",
                   "Gradients cannot reach it (detached graph, frozen layer, zero learning rate)",
                   "A mask or multiplier is zero for the whole batch"],
        "fixes": ["Check that the tensor is written to during the step",
                  "Inspect the gradient path and requires_grad flags",
                  "If it is an ordinary zero-initialised tensor, ignore this finding"],
    },
    "tensor_norm_explosion": {
        "causes": ["Weights or activations exploded: learning rate too high or no gradient clipping",
                   "Poor initialization or unnormalised inputs",
                   "Numerical overflow in low precision"],
        "fixes": ["Lower the learning rate and clip gradients",
                  "Check initialization and input scaling", "Inspect the layer's inputs for outliers"],
    },
    "time_sink": {
        "causes": ["One line of the training loop holds most of the time (a sleep, a lock, a queue, a synchronous download)",
                   "A data loader or I/O call is the bottleneck"],
        "fixes": ["Look at the named line and measure how long it takes",
                  "Move data loading or I/O off the critical path",
                  "If the wait is inside a library, the run is input-bound, not stalled"],
    },
    "waste_pinned": {
        "causes": ["A clip, padding or drop rate is active on every single step",
                   "A threshold or limit is set so tight that the normal path is always cut"],
        "fixes": ["Inspect why the value is always at its ceiling",
                  "Raise the limit or fix the data/padding pipeline", "Check whether the clip is setting the step size instead of protecting it"],
    },
    "widening_gap": {
        "causes": ["The model is memorising the training set while validation stops improving",
                   "The validation split differs from the training distribution",
                   "Validation and training are at the data's noise floor"],
        "fixes": ["Add weight decay, dropout or augmentation",
                  "Use early stopping on the validation metric",
                  "Compare the validation gap against the noise in the validation curve"],
    },
}


# ----------------------------------------------------------------------------- finding


class Finding:
    """One thing a check believes about one variable, with the evidence attached."""

    __slots__ = ("check", "variable", "severity", "message", "step", "values",
                 "confidence", "first_seen", "last_seen", "count")

    def __init__(self, check: str, variable: str, severity: str, message: str,
                 step: Optional[int] = None, values: Optional[Dict[str, Any]] = None,
                 confidence: float = 0.5) -> None:
        self.check = check
        self.variable = variable
        self.severity = severity
        self.message = message
        self.step = step
        self.values = values or {}
        self.confidence = confidence
        stamp = time.time()
        self.first_seen = stamp
        self.last_seen = stamp
        self.count = 1

    @property
    def key(self) -> Tuple[str, str]:
        return (self.check, self.variable)

    def to_dict(self) -> Dict[str, Any]:
        data = {
            "check": self.check, "variable": self.variable, "severity": self.severity,
            "message": self.message, "step": self.step, "values": self.values,
            "confidence": round(float(self.confidence), 3),
            "first_seen": self.first_seen, "last_seen": self.last_seen, "count": self.count,
        }
        return enrich_finding(data)

    def __repr__(self) -> str:
        return f"<Finding {self.severity} {self.check}:{self.variable} {self.message!r}>"


def enrich_finding(data: Dict[str, Any]) -> Dict[str, Any]:
    """Attach the human title, likely causes and suggested fixes for a finding dict."""
    check = data.get("check") or ""
    knowledge = CAUSES.get(check, {})
    data["title"] = CHECK_TITLES.get(check, check.replace("_", " ").title())
    data["causes"] = list(data.get("causes") or knowledge.get("causes") or [])
    data["fixes"] = list(data.get("fixes") or knowledge.get("fixes") or [])
    return data


# ----------------------------------------------------------------------------- statistics helpers


def _excursions(values: List[float], line: float) -> Tuple[int, float]:
    low = float("-inf")
    count, highest, settled, above, peak = 0, low, False, False, low
    for value in values:
        if value <= line:
            if above:
                count += 1
                highest = max(highest, peak)
            settled, above, peak = True, False, low
        elif settled:
            above, peak = True, max(peak, value)
    return count, highest


def _as_float(value: Any) -> Optional[float]:
    if isinstance(value, bool) or isinstance(value, (str, bytes, bytearray)):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(value)
    except Exception:
        return None


def _finite(history: Sequence[Any]) -> List[float]:
    out: List[float] = []
    isfinite = math.isfinite
    for value in history:
        if type(value) is float:
            if isfinite(value):
                out.append(value)
            continue
        number = _as_float(value)
        if number is not None and isfinite(number):
            out.append(number)
    return out


def _nonempty(history: Any) -> bool:
    try:
        return history is not None and len(history) > 0
    except TypeError:
        return False


def _loss_stem(name: str) -> str:
    return "_".join(t for t in _tokens(name) if t not in VAL_PREFIXES and t != "train")


def _primary_train_loss(names: Iterable[str]) -> Optional[str]:
    trains = sorted(n for n in names if looks_like_loss(n) and not is_validation(n))
    return next((n for n in trains if _loss_stem(n) == "loss"), trains[0] if trains else None)


def _train_val_pairs(names: Iterable[str]) -> List[Tuple[str, str]]:
    names = list(names)
    primary = _primary_train_loss(names)
    if primary is None:
        return []
    trains = [n for n in names if looks_like_loss(n) and not is_validation(n)]
    pairs = []
    for val in sorted(n for n in names if looks_like_loss(n) and is_validation(n)):
        stem = _loss_stem(val)
        pairs.append((next((n for n in sorted(trains) if _loss_stem(n) == stem), primary), val))
    return pairs


def _mean(values: Sequence[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def _scaled(values: Sequence[float]) -> Tuple[List[float], float]:
    biggest = max((abs(v) for v in values), default=0.0)
    if biggest > 1e150:
        return [v / biggest for v in values], biggest
    return list(values), 1.0


def _stdev(values: Sequence[float]) -> float:
    if len(values) < 2:
        return 0.0
    scaled, scale = _scaled(values)
    mean = _mean(scaled)
    return (sum((v - mean) ** 2 for v in scaled) / (len(scaled) - 1)) ** 0.5 * scale


def _median(values: Sequence[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return 0.5 * (ordered[mid - 1] + ordered[mid])


def _trend(values: Sequence[float]) -> Tuple[float, float, float]:
    """Slope per reading, its t-statistic, and the fraction of variance explained."""
    n = len(values)
    if n < 4:
        return 0.0, 0.0, 0.0
    values, scale = _scaled(values)
    mean_x = (n - 1) / 2.0
    mean_y = _mean(values)
    sxx = sum((i - mean_x) ** 2 for i in range(n))
    sxy = sum((i - mean_x) * (values[i] - mean_y) for i in range(n))
    if sxx <= 0:
        return 0.0, 0.0, 0.0
    slope = sxy / sxx
    residuals = [values[i] - (mean_y + slope * (i - mean_x)) for i in range(n)]
    total = sum((v - mean_y) ** 2 for v in values)
    unexplained = sum(r ** 2 for r in residuals)
    explained = 1.0 - (unexplained / total) if total > 0 else 0.0
    scatter = (unexplained / (n - 2)) ** 0.5
    standard_error = scatter / (sxx ** 0.5)
    if standard_error <= 0:
        return slope * scale, (99.0 if slope else 0.0), (1.0 if slope else 0.0)
    return slope * scale, slope / standard_error, explained


def _lag1(values: Sequence[float]) -> float:
    if len(values) < 3:
        return 0.0
    scaled, _ = _scaled(values)
    centre = _mean(scaled)
    variance = sum((v - centre) ** 2 for v in scaled)
    if variance <= 0:
        return 0.0
    return sum((scaled[i] - centre) * (scaled[i + 1] - centre)
               for i in range(len(scaled) - 1)) / variance


def _lowest_sustained(values: Sequence[float], span: int) -> float:
    if span <= 0 or len(values) < span:
        return _mean(values)
    total = sum(values[:span])
    best = total
    for i in range(span, len(values)):
        total += values[i] - values[i - span]
        if total < best:
            best = total
    return best / span


def _quantile(values: Sequence[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, int(round(q * (len(ordered) - 1)))))]


def _resolution(value: float) -> float:
    """The smallest step this reading could show: its last written decimal or ulp."""
    if value == 0.0 or not math.isfinite(value):
        return 0.0
    text = repr(value)
    mantissa, _, exponent = text.partition("e")
    fraction = mantissa.partition(".")[2]
    fraction = "" if fraction == "0" else fraction
    decimal = 10.0 ** ((int(exponent) if exponent else 0) - len(fraction))
    binary = math.ulp(value)
    for fmt, bits in (("<e", 10), ("<f", 23)):
        try:
            if struct.unpack(fmt, struct.pack(fmt, value))[0] == value:
                binary = 2.0 ** (math.frexp(abs(value))[1] - 1 - bits)
                break
        except (OverflowError, struct.error):
            continue
    return max(decimal, binary)


def _grid(values: Sequence[float]) -> float:
    steps = [_resolution(v) for v in values if v != 0.0]
    return min(steps) if steps else 0.0


def _confidence(observed: float, threshold: float, points: int) -> float:
    if threshold <= 0:
        margin = 1.0 if observed > 0 else 0.0
    else:
        margin = min(1.0, max(0.0, (observed - threshold) / max(threshold, 1e-12)))
    evidence = min(1.0, points / 30.0)
    return round(0.4 + 0.4 * margin + 0.2 * evidence, 3)


_NEVER_LEARNED_CRITICAL_READINGS = 30
_ANCHOR_READINGS = 20


# ----------------------------------------------------------------------------- engine


class DetectionEngine:
    """Runs the checks and decides when a belief is worth raising."""

    SANE_CONFIG_KEYS = ("lr", "learning_rate", "batch_size", "num_classes", "n_classes", "epochs",
                        "max_len", "seq_len", "hidden_size", "embed_dim", "vocab_size", "num_layers",
                        "weight_decay", "dropout", "temperature", "eps", "grad_clip")
    # Hyperparameters whose working range is narrow enough that being outside it is a
    # mistake rather than a choice (ported from Pulse 2.0).
    SANE_RANGES: Dict[str, Tuple[float, float, str]] = {
        "adam_eps": (1e-12, 1e-4, "Adam's epsilon swamps the second moment above ~1e-4, "
                                  "which silently shrinks every step"),
        "eps": (1e-12, 1e-4, "an optimizer epsilon this large swamps the second moment"),
        "bn_momentum": (1e-4, 1.0, "BatchNorm momentum of zero means the running statistics "
                                   "never update, so eval uses the values it was initialised with"),
        "dropout": (0.0, 0.9, "a dropout rate at or above 0.9 removes almost the whole layer"),
        "weight_decay": (0.0, 1.0, "weight decay above 1.0 will pull the weights to zero faster "
                                   "than the loss can put them back"),
        "clip_norm": (1e-3, 1e6, "a clip norm this small makes the clip, not the gradient, "
                                 "decide the step"),
        "temperature": (1e-4, 100.0, "a softmax temperature outside this range is either a hard "
                                     "argmax or a uniform distribution"),
    }
    SHARD_TOKENS = ("rank", "shard", "worker", "gpu", "node", "replica", "device",
                    "proc", "expert", "partition", "run", "seed", "fold")

    def __init__(self, sensitivity: float = 0.3, confirmations: int = 2, rearm_after: int = 3,
                 overrides: Optional[Dict[str, float]] = None, require_new_data: bool = False) -> None:
        self.sensitivity = sensitivity
        self.require_new_data = bool(require_new_data)
        self._streak_evidence: Dict[Tuple[str, str], Any] = {}
        self._openings: Dict[str, float] = {}
        self._lengths: Dict[str, int] = {}
        self._counts: Dict[str, int] = {}
        self._settled_at: Dict[str, float] = {}
        self._finite_all: Dict[str, List[float]] = {}
        self.last_error: Optional[str] = None
        self.overrides: Dict[str, float] = dict(overrides or {})
        self.confirmations = max(1, int(confirmations))
        self.rearm_after = max(1, int(rearm_after))
        self.active: Dict[Tuple[str, str], Finding] = {}
        self._streak: Dict[Tuple[str, str], int] = {}
        self._clear_streak: Dict[Tuple[str, str], int] = {}
        self._baselines: Dict[str, float] = {}
        self._already_good = False
        self._run_is_moving = True
        self._lr_restarts = False
        self._tensor_seen: Dict[str, Dict[str, Any]] = {}

    # ------------------------------------------------------------------ public

    def set_baseline(self, variable: str, value: float) -> None:
        self._baselines[variable] = float(value)

    def forget(self, variable: str) -> None:
        for memory in (self._openings, self._lengths, self._counts, self._settled_at):
            memory.pop(variable, None)

    def update(self, histories: Dict[str, Sequence[Any]], *, step: Optional[int] = None,
               tensor_stats: Optional[Dict[str, Dict[str, Any]]] = None,
               counts: Optional[Dict[str, int]] = None) -> Dict[str, List[Finding]]:
        """Evaluate every check. Returns {"raised": [...], "cleared": [...]}."""
        t = thresholds(self.sensitivity)
        t.update({name: value for name, value in self.overrides.items() if value is not None})
        fired: Dict[Tuple[str, str], Finding] = {}
        counts = dict(counts or {})
        histories = {name: list(history) for name, history in (histories or {}).items()
                     if _nonempty(history)}
        for name, history in histories.items():
            count = counts.get(name)
            if (len(history) < self._lengths.get(name, 0)
                    or (count is not None and count < self._counts.get(name, count))):
                self.forget(name)
            self._lengths[name] = len(history)
            if count is not None:
                self._counts[name] = count
            if name not in self._openings and len(history) > ANALYSIS_WINDOW:
                head = _finite(history[:ANALYSIS_WINDOW // 5])
                if head:
                    self._openings[name] = _mean(head)
        finite = {name: _finite(history[-ANALYSIS_WINDOW:])
                  for name, history in histories.items()}
        self._finite_all = finite
        self._already_good = self._success_metric_is_high(finite)
        self._run_is_moving = self._something_is_still_changing(finite)
        self._lr_restarts = self._learning_rate_restarts(finite)

        for name, history in histories.items():
            fired.update(self._guarded(self._check_variable, name, history[-ANALYSIS_WINDOW:],
                                       t, step, finite.get(name) or []))
        for name, entry in (tensor_stats or {}).items():
            fired.update(self._guarded(self._check_tensor, name, entry, step))
        fired.update(self._guarded(self._check_pairs, histories, finite, t, step))

        return self._settle(fired, self._evidence(histories, tensor_stats, counts))

    def _guarded(self, check, *args) -> Dict[Tuple[str, str], Finding]:
        try:
            return {f.key: f for f in check(*args) if f is not None}
        except Exception as exc:  # the detector runs next to training; never raise
            where = getattr(check, "__name__", "check")
            self.last_error = f"{where}: {type(exc).__name__}: {exc}"
            return {}

    @staticmethod
    def _evidence(histories: Dict[str, List[Any]],
                  tensor_stats: Optional[Dict[str, Dict[str, Any]]],
                  counts: Optional[Dict[str, int]] = None) -> Dict[str, Any]:
        counts = counts or {}
        evidence: Dict[str, Any] = {
            name: (counts.get(name, len(history)), repr(history[0]), repr(history[-1]))
            for name, history in histories.items()
        }
        for name, entry in (tensor_stats or {}).items():
            if isinstance(entry, dict):
                stats = entry.get("stats") or {}
                evidence[name] = (entry.get("probes"), repr(sorted(
                    ((k, v) for k, v in stats.items() if k != "history"), key=lambda kv: str(kv[0]))))
        return evidence

    @staticmethod
    def _evidence_for(variable: str, evidence: Dict[str, Any]) -> Any:
        if variable in evidence:
            return evidence[variable]
        if " vs " in variable:
            parts = variable.split(" vs ")
            if all(part in evidence for part in parts):
                return tuple(evidence[part] for part in parts)
        return tuple(sorted(evidence.items(), key=lambda kv: str(kv[0])))

    @staticmethod
    def _learning_rate_restarts(finite: Dict[str, List[float]]) -> bool:
        for name, values in finite.items():
            if not looks_like_lr(name) or len(values) < 3:
                continue
            peak = values[0]
            for before, after in zip(values, values[1:]):
                if before > 0 and after > before * 2.0 and peak >= after * 0.5:
                    return True
                peak = max(peak, before)
        return False

    @staticmethod
    def _something_is_still_changing(histories: Dict[str, Sequence[Any]]) -> bool:
        for name, values in histories.items():
            if not (looks_like_loss(name) or looks_like_metric(name)):
                continue
            tail = list(values)[-6:]
            if len(tail) >= 3 and len(set(tail)) > 1:
                return True
        return False

    @staticmethod
    def _success_metric_is_high(histories: Dict[str, Sequence[Any]]) -> bool:
        for name, values in histories.items():
            if not looks_like_metric(name):
                continue
            if values and max(values) <= 1.0 and _mean(list(values)[-5:]) >= 0.9:
                return True
        return False

    def current(self) -> List[Finding]:
        return sorted(self.active.values(),
                      key=lambda f: (_SEVERITY_ORDER.get(f.severity, 9), -f.confidence))

    # ------------------------------------------------------------------ state machine

    def _settle(self, fired: Dict[Tuple[str, str], Finding],
                evidence: Optional[Dict[str, Any]] = None) -> Dict[str, List[Finding]]:
        raised: List[Finding] = []
        cleared: List[Finding] = []
        for key, finding in fired.items():
            self._clear_streak.pop(key, None)
            needed = 1 if finding.check in _IMMEDIATE_CHECKS else self.confirmations
            streak = self._streak.get(key, 0)
            seen = self._evidence_for(finding.variable, evidence or {})
            if not (self.require_new_data and streak and self._streak_evidence.get(key) == seen):
                streak += 1
                self._streak_evidence[key] = seen
            self._streak[key] = streak
            if key in self.active:
                existing = self.active[key]
                if _SEVERITY_ORDER.get(finding.severity, 9) < _SEVERITY_ORDER.get(existing.severity, 9):
                    finding.first_seen, finding.count = existing.first_seen, existing.count + 1
                    self.active[key] = finding
                    raised.append(finding)
                    continue
                existing.last_seen = time.time()
                existing.count += 1
                existing.message = finding.message
                existing.values = finding.values
                existing.step = finding.step
                existing.confidence = max(existing.confidence, finding.confidence)
                if _SEVERITY_ORDER.get(finding.severity, 9) > _SEVERITY_ORDER.get(existing.severity, 9):
                    existing.severity = finding.severity
                continue
            if streak >= needed:
                self.active[key] = finding
                raised.append(finding)
        for key in list(self.active):
            if key in fired:
                continue
            missed = self._clear_streak.get(key, 0) + 1
            self._clear_streak[key] = missed
            self._streak.pop(key, None)
            if missed >= self.rearm_after:
                cleared.append(self.active.pop(key))
                self._clear_streak.pop(key, None)
        for key in list(self._streak):
            if key not in fired:
                self._streak.pop(key, None)
                self._streak_evidence.pop(key, None)
        return {"raised": raised, "cleared": cleared}

    # ------------------------------------------------------------------ per-variable checks

    def _check_variable(self, name: str, history: List[Any], t: Dict[str, float],
                        step: Optional[int], values: List[float]) -> Iterable[Finding]:
        out: List[Finding] = []
        raw_last = _as_float(history[-1]) if history else None
        if raw_last is not None and not math.isfinite(raw_last):
            kind = "NaN" if math.isnan(raw_last) else "infinite"
            out.append(Finding("nonfinite", name, CRITICAL,
                               f"{name} is {kind}; every step from here is wasted compute",
                               step, {"value": str(raw_last), "points": len(history)}, 1.0))
            return out
        if len(values) < 3:
            return out
        latest = values[-1]
        is_loss = looks_like_loss(name)
        is_metric = looks_like_metric(name)

        out.extend(self._check_repeating(name, values, is_loss, is_metric, step))

        # Frozen: the same bits over and over. Usually a detached graph or an optimizer
        # that never steps. A converged score repeating on a small eval set is not.
        frozen_matters = is_loss or not getattr(self, "_already_good", False)
        if frozen_matters and (is_loss or is_metric) and len(values) >= 6 and len(set(values[-6:])) == 1:
            run = self._frozen_run(name, values, is_loss)
            if run:
                out.append(Finding("frozen", name, WARNING,
                                   f"{name} has been exactly {latest:g} for {run} readings",
                                   step, {"value": latest, "readings": run}, 0.85))

        if looks_like_norm(name) and len(values) >= 5:
            baseline = _mean(values[-50:-1])
            if baseline <= 0 and max(values) <= t["vanishing_norm"]:
                out.append(Finding("norm_collapse", name, WARNING,
                                   f"{name} has been {latest:g} for the whole run: not a norm that collapsed, "
                                   f"one that was never anything else",
                                   step, {"latest": latest, "from_start": True}, 0.8))
            if baseline > 0:
                if latest > baseline * t["explosion_multiplier"]:
                    out.append(Finding("norm_explosion", name, CRITICAL,
                                       f"{name} jumped to {latest:g}, {latest / baseline:.1f}x its recent average",
                                       step, {"latest": latest, "baseline": baseline},
                                       _confidence(latest / baseline, t["explosion_multiplier"], len(values))))
                else:
                    previous = values[-2]
                    vanished = latest < t["vanishing_norm"]
                    fell_off = previous > 0 and latest * t["explosion_multiplier"] < previous
                    if vanished or fell_off:
                        detail = (f"{name} has effectively reached zero ({latest:g})" if vanished
                                  else f"{name} fell from {previous:g} to {latest:g} in one reading")
                        out.append(Finding("norm_collapse", name, WARNING,
                                           f"{detail}: gradients this small stop the model learning",
                                           step, {"latest": latest, "previous": previous,
                                                  "baseline": baseline, "vanished": vanished}, 0.7))
            if len(values) >= 15:
                window = values[-max(15, len(values) // 2):]
                slope, slope_t, explained = _trend(window)
                growth = (window[-1] - window[0]) / (abs(window[0]) or 1.0)
                if slope > 0 and slope_t > 4.0 and explained > 0.7 and growth > 0.5:
                    out.append(Finding("norm_growth", name, WARNING,
                                       f"{name} has grown steadily all run: {window[0]:g} to {window[-1]:g} "
                                       f"over its last {len(window)} readings",
                                       step, {"from": window[0], "to": window[-1], "slope": slope},
                                       _confidence(slope_t, 4.0, len(values))))

        if looks_like_lr(name) and len(values) >= 2:
            previous = values[-2]
            if previous > 0 and latest > 0:
                ratio = latest / previous
                if ratio >= t["lr_jump_ratio"] or ratio <= 1.0 / t["lr_jump_ratio"]:
                    seen_before = any(abs(v - latest) <= 0.1 * latest for v in values[:-2])
                    if not seen_before:
                        out.append(Finding("lr_jump", name, WARNING,
                                           f"{name} changed by {ratio:.3g}x in one step ({previous:g} -> {latest:g})",
                                           step, {"from": previous, "to": latest, "ratio": ratio}, 0.75))

        if looks_like_step_time(name) and len(values) >= 15:
            window = values[-max(15, len(values) // 2):]
            slope, slope_t, explained = _trend(window)
            growth = (window[-1] - window[0]) / (abs(window[0]) or 1.0)
            if slope > 0 and slope_t > 6.0 and explained > 0.8 and growth > 0.5:
                out.append(Finding("slowing_down", name, WARNING,
                                   f"{name} has grown {100 * growth:.0f}% over its last {len(window)} readings "
                                   f"({window[0]:g} to {window[-1]:g}): something is accumulating",
                                   step, {"from": window[0], "to": window[-1], "growth": growth},
                                   _confidence(slope_t, 6.0, len(values))))

        out.extend(self._check_role(name, values, t, step))
        directionless = looks_like_moving_target(name) or self._component_of_improving_total(name)
        if is_loss:
            out.extend(self._check_loss(name, values, t, step, directionless))
        elif is_metric:
            out.extend(self._check_metric(name, values, t, step))
        return out

    def _check_repeating(self, name: str, values: List[float], is_loss: bool, is_metric: bool,
                         step: Optional[int]) -> List[Finding]:
        out: List[Finding] = []
        frozen_matters = is_loss or not getattr(self, "_already_good", False)
        if not (frozen_matters and (is_loss or is_metric) and len(values) >= 12):
            return out
        grid = _grid(values[-40:])
        for period in range(2, min(13, len(values) // 3 + 1)):
            tail = values[-period:]
            if len(set(tail)) == 1:
                break
            levels = (max(tail) - min(tail)) / grid + 1.0 if grid > 0 else float("inf")
            cycles = (3 if levels > 1e6 else
                      max(3, 1 + math.ceil(16.1 / (period * math.log(max(levels, 1.0001))))))
            if cycles * period > len(values):
                continue
            if all(values[-(k + 1) * period:-k * period] == tail for k in range(1, cycles)):
                out.append(Finding("repeating", name, WARNING,
                                   f"{name} is repeating the same {period} readings exactly "
                                   f"({', '.join(f'{v:g}' for v in tail)}): the same data may be going "
                                   f"through the model every time",
                                   step, {"period": period, "cycle": tail}, 0.85))
                break
        return out

    def _frozen_run(self, name: str, values: List[float], is_loss: bool) -> int:
        latest = values[-1]
        run = 1
        while run < len(values) and values[-run - 1] == latest:
            run += 1
        if run < 6:
            return 0
        before = values[-run - 20:-run] if run < len(values) else []
        if not before:
            return 0 if self._settled_at.get(name) == latest else run
        if len(before) < 20 and self._settled_at.get(name) == latest:
            return 0
        if is_loss and latest == 0.0:
            self._settled_at[name] = latest
            return 0
        grid = _grid(before + [latest])
        arrival = abs(latest - before[-1])
        moves = [abs(b - a) for a, b in zip(before, before[1:])]
        usual = _median(moves) if moves else arrival
        crept = len(set(before)) < len(before) or arrival < 0.5 * usual
        if arrival <= 4.0 * grid and crept:
            self._settled_at[name] = latest
            return 0
        self._settled_at.pop(name, None)
        return run

    # ------------------------------------------------------------------ roles

    def _check_role(self, name: str, values: List[float], t: Dict[str, float],
                    step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        if len(values) < 8:
            return out
        latest = values[-1]
        span = max(3, len(values) // 4)
        early, late = _mean(values[:span]), _mean(values[-span:])
        recent = values[-span:]
        is_loss = looks_like_loss(name)
        is_score = looks_like_score(name) and not is_loss

        if is_score:
            peak = max(values)
            trough = _mean(values[-max(2, span // 2):])
            recent_deltas = [b - a for a, b in zip(values[-21:], values[-20:])]
            noise = min(_stdev(values[-20:]), _stdev(recent_deltas) / 2 ** 0.5)
            fallen = peak - trough
            reference = peak if peak > 0 else peak - min(values)
            if (reference > 0 and fallen > max(t["score_drop_frac"] * reference, 3.0 * noise)
                    and values.index(peak) < len(values) - 2):
                severity = CRITICAL if fallen > 0.25 * reference else WARNING
                what = "of its best" if peak > 0 else "of the range it has covered"
                out.append(Finding("score_regression", name, severity,
                                   f"{name} peaked at {peak:.4g} and has fallen to {trough:.4g} "
                                   f"({100 * fallen / reference:.0f}% {what}): higher is better for this one",
                                   step, {"peak": peak, "now": trough, "fallen": fallen},
                                   _confidence(fallen / max(noise, 1e-12), 3.0, len(values))))

        if looks_like_entropy(name) and early > 0 and late < early * t["entropy_collapse_frac"]:
            out.append(Finding("entropy_collapse", name, WARNING,
                               f"{name} has collapsed from {early:.4g} to {late:.4g}: whatever this "
                               f"distributes over is now going to one place",
                               step, {"early": early, "late": late}, 0.8))

        if looks_like_soft_temperature(name) and early > 0 and late < early * 0.2:
            effect = ("the softmax it scales is flattening towards uniform" if "scale" in _tokens(name)
                      else "the softmax it scales is becoming a hard argmax, which makes the loss look better than the model is")
            out.append(Finding("temperature_collapse", name, WARNING,
                               f"{name} collapsed from {early:.4g} to {late:.4g}: {effect}",
                               step, {"early": early, "late": late}, 0.75))

        if looks_like_waste(name):
            share = _mean(recent)
            if 0.98 <= share <= 1.0 + 1e-9 and _stdev(recent) < 1e-9:
                out.append(Finding("waste_pinned", name, WARNING,
                                   f"{name} is pinned at {share:.3g} on every reading: it is not "
                                   f"an exception any more, it is the normal path",
                                   step, {"value": share}, 0.8))
            elif share > t["waste_fraction"] and share > early * 1.5:
                out.append(Finding("waste_rising", name, WARNING,
                                   f"{name} has risen to {share:.3g} (from {early:.3g}): that share of every "
                                   f"batch is not training the model", step, {"early": early, "now": share}, 0.75))
            elif share > t["waste_fraction"] and len(values) >= 12:
                out.append(Finding("waste_high", name, WARNING,
                                   f"{name} has been {share:.3g} for the whole run: that share of every batch "
                                   f"is thrown away, steadily", step, {"share": share}, 0.7))

        if looks_like_utilisation(name) and early > 0 and late < early * t["utilisation_floor"]:
            out.append(Finding("utilisation_drop", name, WARNING,
                               f"{name} fell from {early:.3g} to {late:.3g}: the accelerator is waiting for "
                               f"something, and the run pays for it either way",
                               step, {"early": early, "late": late}, 0.75))

        if looks_like_throughput(name) and early > 0:
            if late <= 0:
                out.append(Finding("throughput_stopped", name, CRITICAL,
                                   f"{name} has reached zero: the run is not making progress",
                                   step, {"early": early}, 0.95))
            elif late < early * t["throughput_drop_frac"]:
                out.append(Finding("throughput_drop", name, WARNING,
                                   f"{name} fell from {early:.4g} to {late:.4g} "
                                   f"({100 * (1 - late / early):.0f}% slower than it started)",
                                   step, {"early": early, "late": late}, 0.75))

        if looks_like_memory(name) and len(values) >= 15 and early > 0:
            window = values[-max(15, len(values) // 2):]
            slope, slope_t, explained = _trend(window)
            growth = (late - early) / abs(early)
            if slope > 0 and slope_t > 4.0 and explained > 0.7 and growth > t["memory_growth_frac"]:
                out.append(Finding("memory_growth", name, WARNING,
                                   f"{name} has grown {100 * growth:.0f}% ({early:.4g} to {late:.4g}) and is still "
                                   f"climbing: this run ends in an OOM",
                                   step, {"early": early, "late": late, "growth": growth},
                                   _confidence(slope_t, 4.0, len(values))))

        if looks_like_counter(name):
            stall = int(t["counter_stall_readings"])
            if len(values) >= stall and len(set(values[-stall:])) == 1 and self._run_is_moving:
                out.append(Finding("counter_stalled", name, WARNING,
                                   f"{name} has not moved from {latest:g} in {stall} readings while the run kept "
                                   f"going: whatever it counts has stopped happening",
                                   step, {"value": latest, "readings": stall}, 0.8))

        if looks_like_hardware_temp(name) and late > 85.0 and late > early:
            out.append(Finding("thermal_risk", name, WARNING,
                               f"{name} has reached {late:.1f} and is still climbing: cards throttle before they fail",
                               step, {"early": early, "late": late}, 0.7))

        if looks_like_clock(name) and early > 0 and late < early * 0.9:
            out.append(Finding("clock_throttled", name, WARNING,
                               f"{name} dropped from {early:.4g} to {late:.4g}: the hardware is running slower "
                               f"than it can", step, {"early": early, "late": late}, 0.7))

        if _has(name, ("_ratio", "imbalance", "skew")) and early > 0 and late > early * 3.0:
            out.append(Finding("imbalance_growing", name, WARNING,
                               f"{name} has grown from {early:.4g} to {late:.4g}: one side is running away "
                               f"from the other", step, {"early": early, "late": late}, 0.7))

        # Progress already made and given back (a resume that lost optimizer state, an LR
        # jump that blew the weights out). Guarded against warm restarts and loss terms.
        if (is_loss and len(values) >= 12 and not looks_like_moving_target(name)
                and not self._lr_restarts and not self._component_of_improving_total(name)):
            window = max(3, len(values) // 5)
            history = values[:-window] or values
            best = _lowest_sustained(history, min(len(history), max(3, window // 2)))
            now = _median(values[-window:])
            tail = history[-20:]
            deltas = [abs(b - a) for a, b in zip(tail, tail[1:])]
            noise = _mean(deltas) if deltas else 0.0
            tail_slope = _trend(values[-window:])[0] if window >= 3 else 0.0
            recovering = tail_slope < -0.02 * abs(now or 1.0)
            elevated = all(v > best * 1.25 for v in values[-window:])
            if (best > 0 and now > best * 1.25 and (now - best) > 3.0 * noise
                    and elevated and not recovering):
                out.append(Finding("progress_lost", name, WARNING,
                                   f"{name} reached {best:.4g} earlier in the run and is now {now:.4g}: the run "
                                   f"has given back progress it had already made",
                                   step, {"best": best, "now": now}, 0.8))

        # Periodic, but not step-to-step. The oscillation check looks for alternation
        # between consecutive readings; unshuffled data gives a clean cycle with the
        # period of an epoch and sails straight past it.
        if (is_loss or is_score) and len(values) >= 24 and not looks_like_moving_target(name):
            finding = self._check_periodicity(name, values, step)
            if finding is not None:
                out.append(finding)
        return out

    @staticmethod
    def _is_error_rate(name: str) -> bool:
        """A classification / word / character error rate: k wrong out of N."""
        return "err" in _lower(name) or _has_token(name, ("wer", "cer"))

    @staticmethod
    def _check_quantisation(name: str, values: List[float],
                            step: Optional[int]) -> Optional[Finding]:
        """Every reading a multiple of one step: the number is on a grid."""
        distinct = sorted(set(values))
        if len(distinct) < 8:
            return None
        rises = sum(1 for a, b in zip(values, values[1:]) if b > a)
        falls = sum(1 for a, b in zip(values, values[1:]) if b < a)
        if min(rises, falls) < max(3, len(values) // 20):
            return None
        gaps = [b - a for a, b in zip(distinct, distinct[1:]) if b - a > 0]
        if len(gaps) < 6:
            return None
        # The grid step is the greatest common divisor of the gaps, not the smallest
        # gap: two readings a grid apart may simply never occur.
        step_size = gaps[0]
        for gap in gaps[1:]:
            a, b = step_size, gap
            for _ in range(48):
                if b < a:
                    a, b = b, a
                if a <= 0:
                    break
                remainder = b - a * math.floor(b / a)
                if remainder <= a * 1e-6:
                    break
                b = remainder
            step_size = a
            if step_size <= 0:
                return None
        spread = distinct[-1] - distinct[0]
        if step_size <= 0 or spread <= 0 or step_size < spread * 1e-9:
            return None
        tolerance = step_size * 0.02
        for gap in gaps:
            if abs(gap / step_size - round(gap / step_size)) * step_size > tolerance:
                return None
        if spread / step_size > len(values) * 40:
            return None
        return Finding("quantised", name, WARNING,
                       f"{name} only ever lands on multiples of {step_size:g}: it is being "
                       f"rounded to a grid, so every improvement smaller than that is being "
                       f"thrown away before you see it",
                       step, {"step": step_size, "levels": len(distinct)}, 0.75)

    @staticmethod
    def _check_periodicity(name: str, values: List[float], step: Optional[int]) -> Optional[Finding]:
        """A cycle at a lag longer than one reading, found by autocorrelation."""
        window = values[-48:]
        n = len(window)
        # High-pass with a centred moving average: subtracting a straight line leaves a
        # smooth bow for exponential decay. The moving average removes the shape, whatever
        # it is, and leaves only what wiggles.
        half = 3
        residuals = []
        for i in range(n):
            lo, hi = max(0, i - half), min(n, i + half + 1)
            residuals.append(window[i] - _mean(window[lo:hi]))

        denominator = sum(r * r for r in residuals)
        if denominator <= 0:
            return None
        scale = (denominator / n) ** 0.5
        if scale <= abs(_mean(window)) * 1e-6:
            return None
        if scale <= _grid(window):
            return None

        def correlation(lag: int) -> float:
            pairs = list(zip(residuals, residuals[lag:]))
            if len(pairs) < 8:
                return 0.0
            return (sum(a * b for a, b in pairs) / len(pairs)) / (denominator / n)

        if correlation(2) > 0.45:
            return None      # step-to-step alternation: that is `oscillation`, not this

        scores = {lag: correlation(lag) for lag in range(3, max(4, n // 4) + 1)}
        if not scores:
            return None
        best_lag = max(scores, key=lambda lag: scores[lag])
        best_score = scores[best_lag]

        others = [s for lag, s in scores.items() if abs(lag - best_lag) > 1]
        if others:
            spread = _stdev(others)
            if spread > 0 and best_score < _mean(others) + 2.5 * spread:
                return None
        # A real cycle comes back in phase at its period, is out of phase at half of it,
        # and comes back again at twice it.
        anti = correlation(best_lag // 2) if best_lag >= 6 else -1.0
        repeat = correlation(best_lag * 2) if best_lag * 2 <= n - 8 else best_score
        if best_lag and best_score > 0.55 and anti < -0.15 and repeat > 0.25:
            return Finding("periodic", name, INFO,
                           f"{name} repeats on a cycle of {best_lag} readings "
                           f"(autocorrelation {best_score:.2f} after removing the trend): this can "
                           f"mean the input order comes round again unshuffled -- or only the "
                           f"sampling's rhythm; whether the loop reshuffles each epoch settles it",
                           step, {"lag": best_lag, "correlation": best_score}, 0.7)
        return None

    _TOTAL_LOSS_NAMES = ("loss", "total_loss", "train_loss", "total", "elbo", "neg_elbo")

    def _component_of_improving_total(self, name: str) -> bool:
        tokens = set(_tokens(name))
        if _lower(name) in self._TOTAL_LOSS_NAMES or not {"loss", "term"} & tokens:
            return False
        split = is_validation(name)
        for total in self._TOTAL_LOSS_NAMES:
            for candidate, values in (getattr(self, "_finite_all", None) or {}).items():
                if candidate == name or _loss_stem(candidate) != total or is_validation(candidate) != split:
                    continue
                if len(values) < 8:
                    continue
                span = max(3, len(values) // 4)
                early, late = _mean(values[:span]), _mean(values[-span:])
                if abs(early) > 0 and (early - late) / abs(early) > 0.02:
                    return True
        return False

    # ------------------------------------------------------------------ loss checks

    def _check_loss(self, name: str, values: List[float], t: Dict[str, float],
                    step: Optional[int], directionless: bool = False) -> Iterable[Finding]:
        out: List[Finding] = []
        latest = values[-1]
        window = values[-20:]

        if len(values) >= 5:
            recent = values[-50:-1]
            baseline = _quantile(recent, 0.1)
            anchor = self._baselines.get(name)
            if anchor is not None and len(values) <= _ANCHOR_READINGS:
                baseline = min(baseline, anchor)
            noise = _stdev(recent)
            big_for_this_run = latest > _mean(recent) + 4.0 * noise
            lived_on = max(values) - min(values)
            real_jump = (latest - baseline) > 0.02 * lived_on
            if baseline > 0:
                ratio = latest / baseline
            else:
                ratio = 1.0 + (latest - baseline) / max(noise, abs(baseline), 1e-12)
            if baseline > 0:
                line = baseline * t["explosion_multiplier"]
            else:
                line = baseline + (t["explosion_multiplier"] - 1.0) * max(noise, abs(baseline), 1e-12)
            bumps, highest = _excursions(values[:-1], line)
            before = values[-53:-3]
            held = (len(before) >= 5 and all(v > line and v > _mean(before) + 4.0 * _stdev(before)
                                             for v in values[-3:]))
            heavy_tail = (bumps >= 2 and latest - baseline <= 1.5 * (highest - baseline) and not held)
            if ratio > t["explosion_multiplier"] and (big_for_this_run or held) and real_jump and not heavy_tail:
                ratio_text = f"{ratio:.1f}x" if ratio < 1000 else f"{ratio:.3g}x"
                size = (f"{ratio_text} its recent floor of {baseline:g}" if baseline > 0
                        else f"up {latest - baseline:g} from its recent floor of {baseline:g}")
                severity = CRITICAL if held else WARNING
                out.append(Finding("loss_spike", name, severity,
                                   f"{name} spiked to {latest:g}, {size}", step,
                                   {"latest": latest, "baseline": baseline},
                                   _confidence(ratio, t["explosion_multiplier"], len(values))))

        opening = self._openings.get(name)
        if opening is None:
            opening = _mean(values[:max(2, len(values) // 5)])

        if len(values) >= 8 and not directionless:
            scale = _mean([abs(v) for v in window]) or 1.0
            converged = (abs(opening) > 1e-12 and (opening - _mean(window)) / abs(opening) >= 0.9)
            resolvable = scale * t["plateau_range_frac"] >= _grid(window)
            if (max(window) - min(window)) <= scale * t["plateau_range_frac"] and not converged and resolvable:
                out.append(Finding("plateau", name, WARNING,
                                   f"{name} has barely moved over its last {len(window)} readings "
                                   f"(range {max(window) - min(window):.3g} around {scale:.3g})",
                                   step, {"range": max(window) - min(window), "scale": scale}, 0.7))

            deltas = [b - a for a, b in zip(window, window[1:])]
            flips = sum(1 for a, b in zip(deltas, deltas[1:]) if a * b < 0)
            mean_step = _mean([abs(d) for d in deltas])
            scale = _mean([abs(v) for v in window]) or 1.0
            horizon = values[-max(len(window), len(values) // 3):]
            half = max(2, len(horizon) // 2)
            net_progress = (_mean(horizon[:half]) - _mean(horizon[-half:])) / (abs(_mean(horizon[:half])) or 1.0)
            if (flips >= t["oscillation_flip_threshold"] and mean_step > scale * t["oscillation_delta_frac"]
                    and _lag1(window) <= t["oscillation_correlation"] and net_progress < t["stagnation_frac"]):
                out.append(Finding("oscillation", name, WARNING,
                                   f"{name} is bouncing: {flips} direction changes in {len(deltas)} steps, "
                                   f"average move {mean_step:.3g}", step,
                                   {"flips": flips, "mean_step": mean_step},
                                   _confidence(flips, t["oscillation_flip_threshold"], len(values))))

        window_size = max(10, min(int(t["stagnation_window"]), len(values) // 3))
        if len(values) >= 12 and len(values) >= window_size and not directionless:
            recent = values[-window_size:]
            scale = _mean([abs(v) for v in recent]) or 1.0
            spread = (max(recent) - min(recent)) / scale
            quarter = max(2, len(recent) // 4)
            early, late = _mean(recent[:quarter]), _mean(recent[-quarter:])
            improving = (early - late) / abs(early) if abs(early) > 1e-12 else 0.0
            progress = (opening - late) / abs(opening) if abs(opening) > 1e-12 else 0.0
            stalled = spread < t["stagnation_frac"] and improving < t["stagnation_frac"]
            if stalled and progress < 0.9 and not getattr(self, "_already_good", False):
                out.append(Finding("stagnation", name, WARNING,
                                   f"{name} stopped improving at {late:.4g} and has barely moved for "
                                   f"{len(recent)} readings, after coming down {progress * 100:.0f}% from an "
                                   f"opening average of {opening:.4g}",
                                   step, {"early": early, "late": late, "spread": spread, "progress": progress}, 0.65))

        if len(values) >= 15 and not directionless:
            span = max(5, len(values) // 4)
            early, late = _mean(values[:span]), _mean(values[-span:])
            rise = late - early
            slope, slope_t, explained = _trend(values[-max(15, len(values) // 2):])
            diverged = False
            if (abs(early) > 0 and rise > abs(early) * t["divergence_train_frac"]
                    and slope > 0 and slope_t > 6.0 and explained > 0.8):
                severity = CRITICAL if late > early * 2 else WARNING
                out.append(Finding("divergence", name, severity,
                                   f"{name} is climbing, not falling: {early:.4g} over its first {span} readings, "
                                   f"{late:.4g} over its last {span}",
                                   step, {"early": early, "late": late, "rise": rise, "slope": slope},
                                   _confidence(slope_t, 4.0, len(values))))
                diverged = True
            # Exponential blow-ups: a linear fit on raw values is decided by the last few
            # points alone, so a steadily climbing log curve is the clearer evidence.
            if not diverged and all(v > 0 for v in values) and max(values) > min(values) * 50:
                logs = [math.log10(v) for v in values]
                log_early, log_late = _mean(logs[:span]), _mean(logs[-span:])
                if log_late - log_early > 0.3:
                    lslope, lslope_t, lexplained = _trend(logs[-max(15, len(logs) // 2):])
                    if lslope > 0 and lslope_t > 6.0 and lexplained > 0.85:
                        severity = CRITICAL if (log_late - log_early) > 1.0 else WARNING
                        out.append(Finding("divergence", name, severity,
                                           f"{name} is climbing exponentially: {10 ** log_early:.4g} over its first "
                                           f"{span} readings, {10 ** log_late:.4g} over its last {span}",
                                           step, {"early": 10 ** log_early, "late": 10 ** log_late,
                                                  "rise": rise, "decades": log_late - log_early},
                                           _confidence(lslope_t, 4.0, len(values))))

        if len(values) >= 10 and not directionless:
            span = max(2, len(values) // 5)
            head = max(2, min(span, 5))
            start, end = _mean(values[:head]), _mean(values[-span:])
            best = _lowest_sustained(values, span)
            worth = abs(start) * (1.0 - t["never_learned_ratio"])
            if worth > 0 and (start - end) < worth and (start - best) < worth:
                severity = CRITICAL if len(values) >= _NEVER_LEARNED_CRITICAL_READINGS else WARNING
                out.append(Finding("never_learned", name, severity,
                                   f"{name} is no better than when it started ({start:.4g} -> {end:.4g} over "
                                   f"{len(values)} readings): this run is not learning",
                                   step, {"start": start, "end": end, "points": len(values)}, 0.9))

        # Values rounded to a grid: fp16 accumulation, a metric averaged in an integer
        # dtype. Losses only; a score computed as k-correct-out-of-N lands on a grid
        # by arithmetic, not by anything going wrong.
        if len(values) >= 20 and not self._is_error_rate(name):
            finding = self._check_quantisation(name, values, step)
            if finding is not None:
                out.append(finding)

        if is_validation(name) and len(values) >= 5 and not directionless:
            last5 = values[-5:]
            worsening = sum(1 for a, b in zip(last5, last5[1:]) if b > a)
            noise = _stdev(values[-20:])
            if worsening >= 4 and last5[-1] > last5[0] > 0 and (last5[-1] - last5[0]) > 2.0 * noise:
                out.append(Finding("val_regression", name, WARNING,
                                   f"{name} has worsened in {worsening} of its last 4 steps "
                                   f"({last5[0]:.4g} -> {last5[-1]:.4g})",
                                   step, {"from": last5[0], "to": last5[-1]}, 0.8))
            elif len(values) >= 8:
                half = len(values) // 2
                early, late = _mean(values[:half]), _mean(values[half:])
                noise = _stdev(values) * (2.0 / half) ** 0.5 if half else 0.0
                if early > 0 and late > early * (1 + t["stagnation_frac"]) and (late - early) > 3.0 * noise:
                    out.append(Finding("val_drift", name, WARNING,
                                       f"{name} is drifting up: {early:.4g} early, {late:.4g} late",
                                       step, {"early": early, "late": late}, 0.65))
        return out

    # ------------------------------------------------------------------ metric checks

    def _check_metric(self, name: str, values: List[float], t: Dict[str, float],
                      step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        unit_scale = max(values) <= 1.0 + 1e-9
        if unit_scale and 2 <= len(values) <= 6 and min(values[-2:]) >= t["perfect_metric"]:
            out.append(Finding("suspiciously_perfect", name, WARNING,
                               f"{name} reached {max(values):.4g} within {len(values)} readings, which can mean "
                               f"the labels are reachable from the inputs, all labels are one class, or the task "
                               f"is that easy; the code and data say which",
                               step, {"value": max(values), "points": len(values)}, 0.7))
        elif (unit_scale and is_validation(name) and len(values) >= 8
                and min(values[-8:]) >= t["perfect_metric"]):
            out.append(Finding("suspiciously_perfect", name, WARNING,
                               f"{name} has been at {values[-1]:.4g} for its last 8 readings: a validation score "
                               f"that stays at the ceiling can mean labels leak from the inputs or all labels "
                               f"are one class",
                               step, {"value": values[-1], "points": len(values)}, 0.7))
        if len(values) >= 10:
            quarter = max(2, len(values) // 4)
            early, late = _mean(values[:quarter]), _mean(values[-quarter:])
            at_ceiling = unit_scale and late >= 0.99
            if abs(early) > 1e-12 and abs(late - early) / abs(early) < t["stagnation_frac"] and not at_ceiling:
                out.append(Finding("metric_stagnation", name, INFO,
                                   f"{name} has barely moved: {early:.4g} over its first {quarter} readings and "
                                   f"{late:.4g} over its last {quarter} ({len(values)} in all)",
                                   step, {"early": early, "late": late}, 0.6))
        return out

    # ------------------------------------------------------------------ pair checks

    def _check_pairs(self, histories: Dict[str, List[Any]], finite: Dict[str, List[float]],
                     t: Dict[str, float], step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        losses = {name: list(hist) for name, hist in finite.items() if looks_like_loss(name)}
        train = _primary_train_loss(losses)
        out.extend(self._check_metric_against_loss(finite, losses, train, t, step))
        for train_name, val_name in _train_val_pairs(losses):
            out.extend(self._check_overfitting(losses[train_name], losses[val_name],
                                               train_name, val_name, t, step))
        out.extend(self._check_relations(finite, histories, t, step))
        return out

    # ------------------------------------------------------------------ relation checks

    @classmethod
    def _group_key(cls, name: str) -> Optional[str]:
        """`loss_rank3` -> `loss_rank`, `expert_2_frac` -> `expert_frac`.

        Runs that shard something log it once per shard under a numbered name. Those
        series are supposed to be the same number, so their disagreement is a signal
        no single one of them carries.
        """
        lowered = _lower(name)
        if not any(token in lowered for token in cls.SHARD_TOKENS):
            return None
        stripped = re.sub(r"(?:^|(?<=[_\-/]))(\d+)(?=$|[_\-/])", "", lowered)
        stripped = re.sub(r"\d+$", "", stripped)
        stripped = re.sub(r"[_\-/]{2,}", "_", stripped).strip("_-/")
        return stripped if stripped and stripped != lowered else None

    @staticmethod
    def _twins(series: Dict[str, List[float]]) -> List[Tuple[str, str]]:
        """Pairs that name the same quantity measured two ways."""
        pairs: List[Tuple[str, str]] = []
        names = sorted(series)
        qualifiers = ("ema_", "shadow_", "avg_", "smoothed_", "teacher_", "student_",
                      "text_", "image_", "audio_", "video_", "online_", "target_")
        for i, a in enumerate(names):
            low_a = _lower(a)
            for b in names[i + 1:]:
                low_b = _lower(b)
                if is_validation(a) != is_validation(b):
                    continue
                stem_a, stem_b = low_a, low_b
                for q in qualifiers:
                    stem_a = stem_a.replace(q, "")
                    stem_b = stem_b.replace(q, "")
                if stem_a == stem_b and low_a != low_b:
                    pairs.append((a, b))
        return pairs

    def _check_relations(self, finite: Dict[str, List[float]],
                         histories: Dict[str, List[Any]], t: Dict[str, float],
                         step: Optional[int]) -> Iterable[Finding]:
        """Checks that need more than one variable to mean anything."""
        out: List[Finding] = []
        series = {name: values for name, values in finite.items() if len(values) >= 8}
        if len(series) < 2:
            return out

        # --- shards that are supposed to agree ------------------------------------
        groups: Dict[str, List[str]] = {}
        for name in series:
            key = self._group_key(name)
            if key:
                groups.setdefault(key, []).append(name)
        for key, members in groups.items():
            if len(members) < 2:
                continue
            latest = {name: series[name][-1] for name in members}
            values = list(latest.values())
            centre = _mean(values)
            spread = max(values) - min(values)
            if abs(centre) < 1e-12:
                continue
            head = max(3, min(len(series[m]) for m in members) // 4)
            first = [_mean(series[m][:head]) for m in members]
            early_spread = max(first) - min(first)
            early_centre = _mean(first)

            # They agreed and no longer do.
            drifted = (early_spread <= abs(early_centre or 1.0) * 0.05
                       and spread > abs(centre) * t["group_spread_frac"])
            if drifted:
                worst = max(latest, key=lambda n: abs(latest[n] - centre))
                out.append(Finding("group_diverged", key, CRITICAL,
                                   f"{len(members)} series under {key} started together and are now "
                                   f"{spread:.4g} apart ({min(values):.4g} to {max(values):.4g}), "
                                   f"furthest is {worst}: they are no longer the same number",
                                   step, {"members": sorted(members), "spread": spread,
                                          "early_spread": early_spread, "worst": worst},
                                   _confidence(spread / abs(centre), t["group_spread_frac"],
                                               len(members))))
                continue

            # One of them has always been the odd one out.
            if len(members) >= 3 and spread > abs(centre) * t["group_spread_frac"]:
                worst = max(latest, key=lambda n: abs(latest[n] - centre))
                rest = [v for n, v in latest.items() if n != worst]
                rest_mean = _mean(rest)
                if abs(rest_mean) > 1e-12 and abs(latest[worst] - rest_mean) > abs(rest_mean) * 0.5:
                    out.append(Finding("group_outlier", key, WARNING,
                                       f"{worst} is {latest[worst]:.4g} while the other "
                                       f"{len(rest)} under {key} average {rest_mean:.4g}: one "
                                       f"worker out of step holds all of them up",
                                       step, {"members": sorted(members), "worst": worst,
                                              "value": latest[worst], "others": rest_mean}, 0.8))

        # --- two series that used to track each other -----------------------------
        for a, b in self._twins(series):
            first, second = series[a], series[b]
            n = min(len(first), len(second))
            if n < 10:
                continue
            head = max(3, n // 4)
            early_gap = abs(_mean(first[:head]) - _mean(second[:head]))
            late_gap = abs(_mean(first[-head:]) - _mean(second[-head:]))
            scale = max(abs(_mean(first[-head:])), abs(_mean(second[-head:])), 1e-12)
            if late_gap <= scale * 0.15:
                continue
            if late_gap > max(early_gap * t["pair_drift_ratio"], scale * 0.25):
                out.append(Finding("pair_drift", f"{a} vs {b}", WARNING,
                                   f"{a} and {b} started {early_gap:.4g} apart and are now "
                                   f"{late_gap:.4g} apart: they track each other when things are "
                                   f"working, and they have come apart",
                                   step, {"pair": [a, b], "early_gap": early_gap,
                                          "late_gap": late_gap}, 0.7))

        # --- two series that are suspiciously the same ----------------------------
        names = sorted(series)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                if not (is_validation(a) != is_validation(b)):
                    continue
                first, second = series[a], series[b]
                n = min(len(first), len(second))
                if n < 10:
                    continue
                if len(set(first[-n:])) < 3:
                    continue
                if all(abs(x - y) <= t["identical_tolerance"]
                       for x, y in zip(first[-n:], second[-n:])):
                    out.append(Finding("identical_series", f"{a} vs {b}", WARNING,
                                       f"{a} and {b} are identical to within {t['identical_tolerance']:g} "
                                       f"over {n} readings: validation is being computed on the "
                                       f"training data",
                                       step, {"pair": [a, b], "readings": n}, 0.9))

        out.extend(self._check_known_relations(series, t, step))
        out.extend(self._check_objective_gamed(series, t, step))
        out.extend(self._check_widening_gap(series, t, step))
        out.extend(self._check_chance_level(series, histories, t, step))
        out.extend(self._check_component_collapse(series, t, step))
        out.extend(self._check_eval_noise(series, t, step))
        out.extend(self._check_hyperparameters(series, step))
        return out

    @staticmethod
    def _check_component_collapse(series: Dict[str, List[float]], t: Dict[str, float],
                                  step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        losses = {n: v for n, v in series.items()
                  if looks_like_loss(n) and not is_validation(n) and len(v) >= 12}
        components = {n: v for n, v in losses.items()
                      if _lower(n) not in ("loss", "total_loss", "total", "train_loss")
                      and {"loss", "term"} & set(_tokens(n))}
        if len(components) < 2:
            return out
        head = max(3, min(len(v) for v in components.values()) // 4)
        early_total = sum(abs(_mean(v[:head])) for v in components.values())
        late_total = sum(abs(_mean(v[-head:])) for v in components.values())
        if early_total <= 0 or late_total <= 0:
            return out
        for name, values in components.items():
            early, late = abs(_mean(values[:head])), abs(_mean(values[-head:]))
            early_share, late_share = early / early_total, late / late_total
            if (early_share > 0.20 and late_share < t["component_share_floor"]
                    and late < early * 0.2):
                out.append(Finding("component_collapse", name, WARNING,
                                   f"{name} was {100 * early_share:.0f}% of the objective and is now "
                                   f"{100 * late_share:.0f}% ({early:.4g} to {late:.4g}): this term "
                                   f"has stopped contributing, so the total is improving on what is "
                                   f"left of it",
                                   step, {"early_share": early_share, "late_share": late_share,
                                          "early": early, "late": late}, 0.75))
        return out

    @staticmethod
    def _check_eval_noise(series: Dict[str, List[float]], t: Dict[str, float],
                          step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        for train, val in _train_val_pairs(series):
            out.extend(DetectionEngine._check_eval_noise_pair(series, train, val, step))
        return out

    @staticmethod
    def _check_eval_noise_pair(series: Dict[str, List[float]], train: str, val: str,
                               step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        t_hist, v_hist = series[train], series[val]
        if len(t_hist) < 20 or len(v_hist) < 20:
            return out

        def jitter(values: List[float]) -> float:
            steps = [abs(b - a) for a, b in zip(values, values[1:])]
            return _mean(steps[-20:]) if steps else 0.0

        train_jitter, val_jitter = jitter(t_hist), jitter(v_hist)
        if train_jitter <= 0 or val_jitter <= 0:
            return out
        scale = abs(_mean(v_hist[-10:])) or 1.0
        floor = max(train_jitter, 0.002 * scale)
        if val_jitter > floor * 6.0 and val_jitter > 0.60 * scale:
            out.append(Finding("eval_unstable", val, WARNING,
                               f"{val} moves {val_jitter:.4g} between readings while {train} moves "
                               f"{train_jitter:.4g} -- {val_jitter / train_jitter:.0f}x as much. "
                               f"Either the eval set is too small to measure this, or the model is "
                               f"not in eval mode; either way this number cannot be compared to "
                               f"itself",
                               step, {"val_jitter": val_jitter, "train_jitter": train_jitter}, 0.75))
        return out

    def _check_hyperparameters(self, series: Dict[str, List[float]],
                               step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        for name, values in series.items():
            padded = "_" + re.sub(r"[^a-z0-9]+", "_", _lower(name)).strip("_") + "_"
            for key, (low, high, why) in self.SANE_RANGES.items():
                if f"_{key}_" not in padded:
                    continue
                if looks_like_hardware_temp(name):
                    break
                if key == "eps" and {"clip", "greedy", "smoothing"} & set(_tokens(name)):
                    break
                latest = values[-1]
                if len(set(values)) > 3:
                    break
                if low <= latest <= high:
                    break
                out.append(Finding("hyperparameter_out_of_range", name, WARNING,
                                   f"{name} is {latest:g}, outside the {low:g}..{high:g} range it "
                                   f"works in: {why}",
                                   step, {"value": latest, "low": low, "high": high}, 0.8))
                break
        return out

    @staticmethod
    def _check_known_relations(series: Dict[str, List[float]], t: Dict[str, float],
                               step: Optional[int]) -> Iterable[Finding]:
        """Numbers with a defined relationship to each other, checked against it."""
        out: List[Finding] = []

        def is_ppl(n: str) -> bool:
            return "perplexity" in _lower(n) or "ppl" in _tokens(n)

        for ppl_name in sorted(n for n in series if is_ppl(n)):
            split = is_validation(ppl_name)
            candidates = sorted(n for n in series if looks_like_loss(n) and not is_ppl(n)
                                and is_validation(n) == split)
            if not candidates:
                continue
            stem = _loss_stem(ppl_name).replace("perplexity", "loss").replace("ppl", "loss")
            loss_name = next((n for n in candidates if _loss_stem(n) == stem),
                             next((n for n in candidates if _loss_stem(n) == "loss"), candidates[0]))
            out.extend(DetectionEngine._check_perplexity(series[loss_name], series[ppl_name],
                                                         ppl_name, t, step))
        return out

    @staticmethod
    def _check_perplexity(loss: List[float], ppl: List[float], ppl_name: str,
                          t: Dict[str, float], step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        n = min(len(loss), len(ppl))
        if n < 8:
            return out
        errors = []
        for a, b in zip(loss[-n:], ppl[-n:]):
            if not (-50 < a < 50) or b <= 0:
                continue
            expected = math.exp(a)
            errors.append(abs(b - expected) / max(expected, 1e-12))
        if errors and _mean(errors) > max(t["relation_tolerance"], 0.05):
            out.append(Finding("relationship_broken", ppl_name, WARNING,
                               f"{ppl_name} is not exp(loss): off by {100 * _mean(errors):.0f}% on "
                               f"average over {len(errors)} readings, so one of the two is being "
                               f"computed wrong",
                               step, {"mean_error": _mean(errors), "readings": len(errors)}, 0.8))
        return out

    @staticmethod
    def _check_objective_gamed(series: Dict[str, List[float]], t: Dict[str, float],
                               step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        companions = ("episode_length", "ep_len", "episode_len", "steps_per_episode",
                      "solve_rate", "task_success", "coverage", "diversity")
        scores = {n: v for n, v in series.items()
                  if looks_like_score(n) and not looks_like_loss(n) and len(v) >= 12}
        others = {n: v for n, v in series.items() if _has(n, companions)}
        for score_name, score in scores.items():
            span = max(3, len(score) // 4)
            score_gain = _mean(score[-span:]) - _mean(score[:span])
            if score_gain <= 0 or abs(_mean(score[:span])) < 1e-12:
                continue
            if score_gain / max(abs(_mean(score[:span])), 1e-12) < 0.15:
                continue
            for other_name, other in others.items():
                n = min(len(score), len(other))
                if n < 12:
                    continue
                o_span = max(3, n // 4)
                early, late = _mean(other[:o_span]), _mean(other[-o_span:])
                if early <= 0 or late > early * 0.6:
                    continue
                out.append(Finding("objective_gamed", score_name, WARNING,
                                   f"{score_name} is rising while {other_name} collapsed from "
                                   f"{early:.4g} to {late:.4g}: the score is going up without the "
                                   f"task being done",
                                   step, {"score": score_name, "companion": other_name,
                                          "early": early, "late": late}, 0.8))
        return out

    @staticmethod
    def _check_widening_gap(series: Dict[str, List[float]], t: Dict[str, float],
                            step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        for train, val in _train_val_pairs(series):
            out.extend(DetectionEngine._check_widening_gap_pair(series, train, val, step))
        return out

    @staticmethod
    def _check_widening_gap_pair(series: Dict[str, List[float]], train: str, val: str,
                                 step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        t_hist, v_hist = series[train], series[val]
        n = min(len(t_hist), len(v_hist))
        if n < 14:
            return out
        head = max(4, n // 3)
        early_gap = _mean(v_hist[-n:][:head]) - _mean(t_hist[-n:][:head])
        late_gap = _mean(v_hist[-head:]) - _mean(t_hist[-head:])
        val_early, val_late = _mean(v_hist[-n:][:head]), _mean(v_hist[-head:])
        train_early, train_late = _mean(t_hist[-n:][:head]), _mean(t_hist[-head:])
        if train_early <= 0 or val_early <= 0:
            return out
        train_gain = (train_early - train_late) / abs(train_early)
        val_gain = (val_early - val_late) / abs(val_early)
        val_noise = _stdev(v_hist[-n:])
        if (train_gain > 0.15 and val_gain < 0.02
                and late_gap > early_gap + max(2.0 * val_noise, 0.05 * abs(val_early))
                and late_gap > 0):
            out.append(Finding("widening_gap", val, WARNING,
                               f"{train} improved {100 * train_gain:.0f}% while {val} moved "
                               f"{100 * val_gain:.0f}%: the gap between them went from "
                               f"{early_gap:.4g} to {late_gap:.4g}: that can be memorising without "
                               f"{val} ever having to get worse -- or both sitting at the data's noise "
                               f"floor, where a gap that size means nothing",
                               step, {"train": train, "early_gap": early_gap,
                                      "late_gap": late_gap, "train_gain": train_gain}, 0.75))
        return out

    @staticmethod
    def _check_chance_level(series: Dict[str, List[float]], histories: Dict[str, Sequence[Any]],
                            t: Dict[str, float], step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        count = None
        for name, history in histories.items():
            if looks_like_class_count(name):
                values = _finite(list(history)[-8:])
                if values and values[-1] >= 2:
                    count = values[-1]
                    break
        if count is None:
            return out
        chance = math.log(count)
        for name, values in series.items():
            if not looks_like_loss(name) or len(values) < 12:
                continue
            recent = values[-max(6, len(values) // 4):]
            if _stdev(recent) > 0.05 * max(chance, 1e-9):
                continue
            if abs(_mean(recent) - chance) <= 0.02 * chance:
                out.append(Finding("chance_level", name, CRITICAL,
                                   f"{name} has settled at {_mean(recent):.4g}, which is ln({count:g}) "
                                   f"= {chance:.4g}: the model is predicting the class prior and has "
                                   f"learned nothing from the inputs",
                                   step, {"loss": _mean(recent), "chance": chance,
                                          "classes": count}, 0.9))
        return out

    def _check_metric_against_loss(self, histories: Dict[str, List[float]],
                                   losses: Dict[str, List[float]], train: Optional[str],
                                   t: Dict[str, float], step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        if not train or getattr(self, "_already_good", False):
            return out
        loss_values = losses[train]
        if len(loss_values) < 12:
            return out
        span = max(3, len(loss_values) // 4)
        loss_early, loss_late = _mean(loss_values[:span]), _mean(loss_values[-span:])
        if loss_early <= 0 or (loss_early - loss_late) / loss_early < 0.2:
            return out
        for name, values in histories.items():
            if not looks_like_metric(name):
                continue
            if len(values) < 12:
                continue
            metric_span = max(3, len(values) // 4)
            early, late = _mean(values[:metric_span]), _mean(values[-metric_span:])
            scale = max(abs(early), _stdev(values), 1e-12)
            if abs(late - early) / scale < t["stagnation_frac"]:
                out.append(Finding("metric_not_improving", name, WARNING,
                                   f"{train} has come down {100 * (loss_early - loss_late) / loss_early:.0f}% "
                                   f"({loss_early:.4g} to {loss_late:.4g}) while {name} has not moved "
                                   f"({early:.4g} to {late:.4g}): the loss is improving on something {name} "
                                   f"does not measure",
                                   step, {"loss_early": loss_early, "loss_late": loss_late,
                                          "metric_early": early, "metric_late": late}, 0.8))
        return out

    @staticmethod
    def _check_overfitting(train_hist: List[float], val_hist: List[float], train: str, val: str,
                           t: Dict[str, float], step: Optional[int]) -> Iterable[Finding]:
        out: List[Finding] = []
        if len(train_hist) < 8 or len(val_hist) < 8:
            return out
        t_half, v_half = len(train_hist) // 2, len(val_hist) // 2
        t_early, t_late = _mean(train_hist[:t_half]), _mean(train_hist[t_half:])
        v_early, v_late = _mean(val_hist[:v_half]), _mean(val_hist[v_half:])
        if abs(t_early) < 1e-12 or abs(v_early) < 1e-12:
            return out
        train_drop = (t_early - t_late) / abs(t_early)
        val_rise = (v_late - v_early) / abs(v_early)
        noise = _stdev(val_hist[v_half:])
        if (train_drop > 0.08 and val_rise > 0.03
                and (v_late - v_early) > 2.0 * noise):
            out.append(Finding("overfitting", f"{train} vs {val}", WARNING,
                               f"{train} fell {100 * train_drop:.0f}% ({t_early:.4g} -> {t_late:.4g}) while {val} "
                               f"rose {100 * val_rise:.0f}% ({v_early:.4g} -> {v_late:.4g}): the model is starting "
                               f"to memorize the training set",
                               step, {"train_early": t_early, "train_late": t_late,
                                      "val_early": v_early, "val_late": v_late},
                               _confidence(train_drop + val_rise, 0.15, len(val_hist))))
        return out

    # ------------------------------------------------------------------ tensor checks

    @staticmethod
    def _tensor_role(name: str) -> str:
        tokens = _tokens(name)
        if "grad" in tokens or tokens[-1:] == ["grad"] or name.lower().endswith((".grad", "_grad")):
            return "grad"
        if "act" in tokens or "activation" in tokens or name.lower().endswith((".act", "_act")):
            return "act"
        return "tensor"

    def _check_tensor(self, name: str, entry: Dict[str, Any],
                      step: Optional[int]) -> Iterable[Finding]:
        if not isinstance(entry, dict):
            return []
        finding = self._check_tensor_one(name, entry, step)
        return [finding] if finding is not None else []

    def _check_tensor_one(self, name: str, entry: Dict[str, Any],
                          step: Optional[int]) -> Optional[Finding]:
        stats = entry.get("stats") or {}
        history = [h for h in (entry.get("history") or []) if isinstance(h, dict)]
        seen = self._tensor_seen.get(name, {})
        dtype, device = entry.get("dtype"), entry.get("device")
        changed = None
        if dtype and seen.get("dtype") and seen["dtype"] != dtype:
            changed = Finding("tensor_dtype_change", name, WARNING,
                              f"{name} changed dtype from {seen['dtype']} to {dtype} mid-run",
                              step, {"from": seen["dtype"], "to": dtype}, 0.8)
        elif device and seen.get("device") and seen["device"] != device:
            changed = Finding("tensor_device_change", name, WARNING,
                              f"{name} changed device from {seen['device']} to {device} mid-run",
                              step, {"from": seen["device"], "to": device}, 0.8)
        self._tensor_seen[name] = {"dtype": dtype or seen.get("dtype"),
                                   "device": device or seen.get("device")}
        if changed is not None:
            return changed
        if not stats:
            return None
        nan, inf = stats.get("nan", 0), stats.get("inf", 0)
        if (isinstance(nan, (int, float)) and nan > 0) or (isinstance(inf, (int, float)) and inf > 0):
            return Finding("tensor_nonfinite", name, CRITICAL,
                           f"{name} holds {int(nan)} NaN and {int(inf)} inf values "
                           f"(shape {entry.get('shape')})",
                           step, {"nan": nan, "inf": inf, "shape": entry.get("shape")}, 0.95)
        role = self._tensor_role(name)
        # Values finite but astronomically large, or a floating tensor that is entirely
        # zero: both are invisible to the NaN check. Only applied to non-layer tensors
        # for the all-zero case so a dead activation keeps its own finding.
        std = _as_float(stats.get("std"))
        mean = _as_float(stats.get("mean"))
        shape = entry.get("shape") or stats.get("shape")
        if std is not None and math.isfinite(std) and std > 1e6:
            return Finding("tensor_norm_explosion", name, CRITICAL,
                           f"{name} has a standard deviation of {std:g}: the values are finite and "
                           f"far outside anything a trained weight holds",
                           step, {"std": std, "mean": mean}, 0.9)
        low_dtype = str(dtype or stats.get("dtype") or "").lower()
        integral = "int" in low_dtype or "bool" in low_dtype
        if (role == "tensor" and std is not None and mean is not None and std == 0.0
                and mean == 0.0 and shape and not integral):
            return Finding("tensor_all_zeros", name, WARNING,
                           f"{name} is entirely zero: a layer that was never initialised, or one "
                           f"whose gradients cannot reach it",
                           step, {"shape": list(shape) if isinstance(shape, (list, tuple)) else shape}, 0.85)
        numel = stats.get("numel") or entry.get("numel") or 0
        if role == "act" and numel >= 8:
            zero_frac = stats.get("zero_frac")
            if (isinstance(zero_frac, (int, float)) and zero_frac >= 0.98 and len(history) >= 3
                    and all((h.get("zero_frac") or 0) >= 0.98 for h in history[-3:])):
                return Finding("dead_activation", name, WARNING,
                               f"{name} outputs zeros for {100 * zero_frac:.0f}% of its values across the last "
                               f"{min(len(history), 3)} probes: this layer is not contributing",
                               step, {"zero_frac": zero_frac, "probes": len(history)}, 0.8)
            abs_mean = stats.get("abs_mean")
            if isinstance(abs_mean, (int, float)) and len(history) >= 6:
                earlier = [h.get("abs_mean") for h in history[:-1] if isinstance(h.get("abs_mean"), (int, float))]
                if len(earlier) >= 4:
                    base = _median(earlier)
                    if base > 1e-6 and abs_mean > base * 10.0 and abs_mean > 5.0:
                        return Finding("activation_explosion", name, WARNING,
                                       f"{name} activations grew to mean |x| = {abs_mean:.4g}, "
                                       f"{abs_mean / base:.1f}x their earlier median ({base:.4g})",
                                       step, {"latest": abs_mean, "baseline": base}, 0.75)
        if role == "grad":
            l2 = stats.get("l2")
            if not isinstance(l2, (int, float)):
                return None
            previous = [h.get("l2") for h in history[:-1] if isinstance(h.get("l2"), (int, float))]
            base = _median(previous) if previous else 0.0
            if l2 <= 1e-8 and (not previous or max(previous) <= 1e-6 or len(previous) >= 2):
                return Finding("vanishing_gradient", name, WARNING,
                               f"{name} gradient norm is {l2:.3g}: this layer is barely learning",
                               step, {"l2": l2, "baseline": base}, 0.75)
            if l2 > 1.0 and base > 1e-9 and l2 > base * 20.0:
                return Finding("exploding_gradient", name, WARNING,
                               f"{name} gradient norm jumped to {l2:.4g}, {l2 / base:.0f}x its recent median "
                               f"({base:.4g})", step, {"l2": l2, "baseline": base}, 0.85)
            if base > 1e-3 and l2 < base * 1e-3 and l2 < 1e-4 and len(previous) >= 4:
                return Finding("vanishing_gradient", name, WARNING,
                               f"{name} gradient norm collapsed from a median of {base:.4g} to {l2:.4g}: "
                               f"gradients are vanishing through this layer",
                               step, {"l2": l2, "baseline": base}, 0.75)
        return None
