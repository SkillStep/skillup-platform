import json
import unittest

from skillup_ai_worker.calibration_evidence_v2 import evaluate_pack


def pack():
    return {
        "schema_version": 1,
        "model_revision": "synthetic-model",
        "evaluator_version": "synthetic-rubric",
        "cases": [
            {
                "case_id": f"synthetic-{i}",
                "human_scores": [20, 20],
                "candidate_total": 20,
                "must_review": i >= 30,
                "candidate_requires_review": i >= 30,
            }
            for i in range(35)
        ],
    }


class CalibrationEvidenceTests(unittest.TestCase):
    def test_aggregate_only_and_never_authorizes_production(self):
        report = evaluate_pack(json.dumps(pack()).encode())
        self.assertTrue(report["advisory_threshold_met"])
        self.assertFalse(report["production_approval"])
        self.assertEqual(report["ordinary_within_three"], 30)
        self.assertEqual(len(report["evidence_sha256"]), 64)
        self.assertNotIn("synthetic-0", json.dumps(report))

    def test_missing_and_unsafe_predictions_fail_gate(self):
        value = pack()
        for case in value["cases"][:4]:
            case["candidate_total"] = None
        value["cases"][-1]["candidate_requires_review"] = False
        report = evaluate_pack(json.dumps(value).encode())
        self.assertFalse(report["advisory_threshold_met"])
        self.assertEqual(report["missed_required_review"], 1)

    def test_disagreement_duplicate_and_private_fields_rejected(self):
        for modify in (
            lambda x: x["cases"][0].update(human_scores=[0, 25]),
            lambda x: x["cases"][1].update(case_id=x["cases"][0]["case_id"]),
            lambda x: x["cases"][0].update(private_response="not allowed"),
        ):
            value = pack()
            modify(value)
            with self.assertRaisesRegex(ValueError, "^Invalid calibration evidence\\.$"):
                evaluate_pack(json.dumps(value).encode())

    def test_rejects_duplicate_keys_and_nonfinite_values(self):
        with self.assertRaises(ValueError):
            evaluate_pack(b'{"schema_version":1,"schema_version":1}')
        with self.assertRaises(ValueError):
            evaluate_pack(b'{"schema_version":NaN}')
