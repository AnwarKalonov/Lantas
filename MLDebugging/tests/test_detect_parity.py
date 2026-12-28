"""Parity tests for the 17 Pulse 2.0 finding kinds ported into the Pulse 3 engine.

Every check gets a crafted positive case (it must raise on the injected pattern)
and a negative case (it must stay quiet on healthy data of the same shape).
"""
from __future__ import annotations

import math
import shutil
import tempfile
import time
import unittest

from pulse.core.analysis import SessionAnalysis
from pulse.core.detect import DetectionEngine


def raised_checks(histories, tensor_stats=None, rounds=4, sensitivity=0.3):
    """Feed the same histories for several rounds and collect every raised check."""
    engine = DetectionEngine(sensitivity=sensitivity, confirmations=2)
    seen = set()
    for _ in range(rounds):
        result = engine.update({name: list(values) for name, values in histories.items()},
                               tensor_stats=tensor_stats)
        seen.update(finding.check for finding in result.get("raised", []))
    return seen


def decay(start, end, n):
    step = (end - start) / float(max(1, n - 1))
    return [start + step * i for i in range(n)]


class ChanceLevelTest(unittest.TestCase):
    def test_settled_at_log_classes_raises(self):
        chance = math.log(5)
        loss = [chance + 0.004 * ((i % 5) - 2) for i in range(40)]
        checks = raised_checks({"loss": loss, "num_classes": [5] * 40})
        self.assertIn("chance_level", checks)

    def test_learning_loss_does_not_raise(self):
        loss = decay(2.0, 0.4, 40)
        checks = raised_checks({"loss": loss, "num_classes": [5] * 40})
        self.assertNotIn("chance_level", checks)


class ComponentCollapseTest(unittest.TestCase):
    def test_kl_term_collapsing_raises(self):
        n = 40
        kl = [max(0.01, 8.0 * (0.75 ** i)) for i in range(n)]
        recon = [1.2 - 0.01 * i for i in range(n)]
        total = [max(0.0, a) + b for a, b in zip(kl, recon)]
        checks = raised_checks({"kl_loss": kl, "recon_loss": recon, "loss": total})
        self.assertIn("component_collapse", checks)

    def test_balanced_terms_do_not_raise(self):
        n = 30
        kl = [2.0 * (0.95 ** i) for i in range(n)]
        recon = [4.0 * (0.95 ** i) for i in range(n)]
        total = [a + b for a, b in zip(kl, recon)]
        checks = raised_checks({"kl_loss": kl, "recon_loss": recon, "loss": total})
        self.assertNotIn("component_collapse", checks)


class EvalUnstableTest(unittest.TestCase):
    def test_bouncing_validation_raises(self):
        train = decay(1.5, 1.0, 40)
        val = [1.0 + (0.5 if i % 2 else -0.5) for i in range(40)]
        checks = raised_checks({"train_loss": train, "val_loss": val})
        self.assertIn("eval_unstable", checks)

    def test_smooth_validation_does_not_raise(self):
        train = decay(1.5, 1.0, 40)
        val = decay(1.6, 1.05, 40)
        checks = raised_checks({"train_loss": train, "val_loss": val})
        self.assertNotIn("eval_unstable", checks)


class GroupChecksTest(unittest.TestCase):
    def test_shards_diverging_raise(self):
        n = 30
        a = [1.0] * n
        b = [1.0] * 18 + [1.1 + 0.06 * i for i in range(12)]
        checks = raised_checks({"loss_rank0": a, "loss_rank1": b})
        self.assertIn("group_diverged", checks)

    def test_agreeing_shards_do_not_raise(self):
        n = 30
        a = decay(1.0, 0.5, n)
        checks = raised_checks({"loss_rank0": a, "loss_rank1": list(a)})
        self.assertNotIn("group_diverged", checks)
        self.assertNotIn("group_outlier", checks)

    def test_one_expert_out_of_step_raises_outlier(self):
        n = 30
        checks = raised_checks({
            "expert_0_frac": [0.7] * n,
            "expert_1_frac": [0.15] * n,
            "expert_2_frac": [0.15] * n,
        })
        self.assertIn("group_outlier", checks)


class HyperparameterRangeTest(unittest.TestCase):
    def test_large_adam_eps_raises(self):
        checks = raised_checks({"adam_eps": [0.05] * 10, "loss": decay(1.0, 0.5, 10)})
        self.assertIn("hyperparameter_out_of_range", checks)

    def test_valid_adam_eps_does_not_raise(self):
        checks = raised_checks({"adam_eps": [1e-8] * 10, "loss": decay(1.0, 0.5, 10)})
        self.assertNotIn("hyperparameter_out_of_range", checks)

    def test_dropout_above_ceiling_raises(self):
        checks = raised_checks({"dropout": [0.95] * 10, "loss": decay(1.0, 0.5, 10)})
        self.assertIn("hyperparameter_out_of_range", checks)


class IdenticalSeriesTest(unittest.TestCase):
    def test_val_copy_of_train_raises(self):
        loss = [1.5 - 0.02 * i + 0.01 * (i % 3) for i in range(24)]
        checks = raised_checks({"loss": loss, "val_loss": list(loss)})
        self.assertIn("identical_series", checks)

    def test_distinct_val_does_not_raise(self):
        loss = [1.5 - 0.02 * i + 0.01 * (i % 3) for i in range(24)]
        val = [value + 0.25 + 0.01 * (i % 2) for i, value in enumerate(loss)]
        checks = raised_checks({"loss": loss, "val_loss": val})
        self.assertNotIn("identical_series", checks)


class ObjectiveGamedTest(unittest.TestCase):
    def test_reward_up_episodes_collapsing_raises(self):
        n = 24
        reward = [10.0 + 0.5 * i for i in range(n)]
        length = [100.0 - 3.0 * i for i in range(n)]
        checks = raised_checks({"reward": reward, "episode_length": length})
        self.assertIn("objective_gamed", checks)

    def test_reward_up_with_healthy_episodes_does_not_raise(self):
        n = 24
        reward = [10.0 + 0.5 * i for i in range(n)]
        length = [100.0 + 0.1 * (i % 3) for i in range(n)]
        checks = raised_checks({"reward": reward, "episode_length": length})
        self.assertNotIn("objective_gamed", checks)


class PairDriftTest(unittest.TestCase):
    def test_ema_drifting_from_loss_raises(self):
        n = 30
        loss = decay(2.0, 0.5, n)
        ema = decay(2.0, 1.6, n)
        checks = raised_checks({"loss": loss, "ema_loss": ema})
        self.assertIn("pair_drift", checks)

    def test_ema_tracking_loss_does_not_raise(self):
        n = 30
        loss = decay(2.0, 0.5, n)
        ema = [value * 1.02 for value in loss]
        checks = raised_checks({"loss": loss, "ema_loss": ema})
        self.assertNotIn("pair_drift", checks)


class PeriodicTest(unittest.TestCase):
    def test_epoch_cycle_raises_info(self):
        n = 48
        loss = [1.5 - 0.005 * i + 0.3 * math.sin(2 * math.pi * i / 8.0) for i in range(n)]
        checks = raised_checks({"loss": loss})
        self.assertIn("periodic", checks)

    def test_smooth_curve_does_not_raise(self):
        n = 48
        loss = [2.0 * math.exp(-0.03 * i) + 0.002 * math.sin(i * 1.9) for i in range(n)]
        checks = raised_checks({"loss": loss})
        self.assertNotIn("periodic", checks)


class QuantisedTest(unittest.TestCase):
    def test_coarse_grid_raises(self):
        n = 40
        loss = [1.0 + 0.05 * (((i * 13) % 11) - 5) for i in range(n)]
        checks = raised_checks({"loss": loss})
        self.assertIn("quantised", checks)

    def test_irregular_values_do_not_raise(self):
        n = 40
        loss = [1.0 + 0.1 * math.sin(i * 1.7) + 0.037 * math.cos(i * 0.53) for i in range(n)]
        checks = raised_checks({"loss": loss})
        self.assertNotIn("quantised", checks)


class RelationshipBrokenTest(unittest.TestCase):
    def test_perplexity_not_exp_of_loss_raises(self):
        loss = [0.5 + 0.01 * i for i in range(12)]
        perplexity = [value * 2.0 for value in loss]
        checks = raised_checks({"loss": loss, "perplexity": perplexity})
        self.assertIn("relationship_broken", checks)

    def test_perplexity_equal_exp_loss_does_not_raise(self):
        loss = [0.5 + 0.01 * i for i in range(12)]
        perplexity = [math.exp(value) for value in loss]
        checks = raised_checks({"loss": loss, "perplexity": perplexity})
        self.assertNotIn("relationship_broken", checks)


class TensorChecksTest(unittest.TestCase):
    @staticmethod
    def entry(stats, dtype="float32", shape=(10, 10), probes=4):
        return {"stats": stats, "history": [stats] * probes, "probes": probes,
                "dtype": dtype, "device": "cpu", "shape": list(shape), "numel": 100}

    def test_huge_std_raises_norm_explosion(self):
        checks = raised_checks({}, {"layer.weight": self.entry({"std": 2e6, "mean": 0.0, "nan": 0, "inf": 0})})
        self.assertIn("tensor_norm_explosion", checks)

    def test_normal_weight_does_not_raise(self):
        checks = raised_checks({}, {"layer.weight": self.entry({"std": 0.05, "mean": 0.0, "nan": 0, "inf": 0})})
        self.assertNotIn("tensor_norm_explosion", checks)
        self.assertNotIn("tensor_all_zeros", checks)

    def test_all_zero_weight_raises(self):
        checks = raised_checks({}, {"layer.weight": self.entry({"std": 0.0, "mean": 0.0, "nan": 0, "inf": 0})})
        self.assertIn("tensor_all_zeros", checks)

    def test_all_zero_integer_tensor_does_not_raise(self):
        checks = raised_checks({}, {"labels": self.entry({"std": 0.0, "mean": 0.0, "nan": 0, "inf": 0},
                                                        dtype="int64", shape=(10,))})
        self.assertNotIn("tensor_all_zeros", checks)


class WastePinnedTest(unittest.TestCase):
    def test_pinned_padding_raises(self):
        checks = raised_checks({"padding_frac": [1.0] * 16, "loss": decay(1.0, 0.8, 16)})
        self.assertIn("waste_pinned", checks)
        self.assertNotIn("waste_high", checks)

    def test_low_padding_does_not_raise(self):
        checks = raised_checks({"padding_frac": [0.1] * 16, "loss": decay(1.0, 0.8, 16)})
        self.assertNotIn("waste_pinned", checks)


class WideningGapTest(unittest.TestCase):
    def test_train_improves_val_stands_still_raises(self):
        n = 30
        train = decay(1.0, 0.3, n)
        val = [1.0 + 0.001 * (i % 3) for i in range(n)]
        checks = raised_checks({"train_loss": train, "val_loss": val})
        self.assertIn("widening_gap", checks)

    def test_both_improving_does_not_raise(self):
        n = 30
        train = decay(1.0, 0.3, n)
        val = [value + 0.05 for value in train]
        checks = raised_checks({"train_loss": train, "val_loss": val})
        self.assertNotIn("widening_gap", checks)


class TimeSinkTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.mkdtemp(prefix="pulse-time-sink-")
        self.analysis = SessionAnalysis(self.temp)

    def tearDown(self):
        shutil.rmtree(self.temp, ignore_errors=True)

    def _where(self, code, samples, seconds, inside=""):
        self.analysis._ingest_event({
            "event": "where", "step": 10, "samples": samples, "seconds": seconds,
            "lines": [{"file": "/tmp/train.py", "line": 42, "code": code,
                       "count": samples, "share": 1.0, "inside": inside}],
        }, time.time())

    def test_sleep_holding_the_loop_raises_warning(self):
        self._where("time.sleep(1.0)", 100, 40.0)
        self._where("time.sleep(1.0)", 100, 40.0)
        findings = [f for f in self.analysis._supplementary_findings() if f["check"] == "time_sink"]
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["variable"], "train.py:42")
        self.assertEqual(findings[0]["severity"], "warning")
        self.assertIn("100%", findings[0]["message"])

    def test_library_wait_is_info(self):
        self._where("item = queue.get()", 100, 40.0, inside="queue.py:get")
        self._where("item = queue.get()", 100, 40.0, inside="queue.py:get")
        findings = [f for f in self.analysis._supplementary_findings() if f["check"] == "time_sink"]
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["severity"], "info")

    def test_compute_line_is_not_a_sink(self):
        self._where("loss = model(x)", 100, 40.0)
        self._where("loss = model(x)", 100, 40.0)
        findings = [f for f in self.analysis._supplementary_findings() if f["check"] == "time_sink"]
        self.assertEqual(findings, [])

    def test_short_profile_is_not_a_sink(self):
        self._where("time.sleep(1.0)", 100, 5.0)
        findings = [f for f in self.analysis._supplementary_findings() if f["check"] == "time_sink"]
        self.assertEqual(findings, [])


if __name__ == "__main__":
    unittest.main()
