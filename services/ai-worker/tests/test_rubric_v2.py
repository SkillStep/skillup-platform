from __future__ import annotations

import json
import unittest

from skillup_ai_worker.errors import OutputValidationError
from skillup_ai_worker.rubric_v2 import (
    CRITERIA,
    CalibrationCase,
    calibration_report,
    validate_rubric_candidate,
)


def fixture() -> dict:
    return {
        "criteria": {key: {"score": 4, "reason": "Synthetic evidence"} for key in CRITERIA},
        "flags": [],
        "requires_review": False,
    }


class RubricV2Tests(unittest.TestCase):
    def test_recomputes_score_without_model_total(self) -> None:
        candidate = validate_rubric_candidate(json.dumps(fixture()))
        self.assertEqual(candidate.total, 20)
        self.assertFalse(candidate.requires_review)

    def test_flags_force_review_even_if_model_disagrees(self) -> None:
        value = fixture()
        value["flags"] = ["possible_injection"]
        result = validate_rubric_candidate(json.dumps(value))
        self.assertTrue(result.requires_review)

    def test_rejects_extra_keys_fraction_bool_and_missing_criterion(self) -> None:
        for score in (True, 2.5, -1, 6):
            value = fixture()
            value["criteria"]["accuracy"]["score"] = score
            with self.assertRaises(OutputValidationError):
                validate_rubric_candidate(json.dumps(value))
        value = fixture()
        value["total"] = 25
        with self.assertRaises(OutputValidationError):
            validate_rubric_candidate(json.dumps(value))
        value = fixture()
        del value["criteria"]["accuracy"]
        with self.assertRaises(OutputValidationError):
            validate_rubric_candidate(json.dumps(value))

    def test_rejects_duplicate_json_keys_and_nonfinite_numbers(self) -> None:
        text = json.dumps(fixture())
        with self.assertRaises(OutputValidationError):
            validate_rubric_candidate(text.replace('"score": 4', '"score": 4, "score": 5', 1))
        with self.assertRaises(OutputValidationError):
            validate_rubric_candidate(text.replace('"score": 4', '"score": NaN', 1))

    def test_calibration_requires_coverage_and_never_approves_production(self) -> None:
        ordinary = [CalibrationCase(str(i), 20, 18, False, False) for i in range(30)]
        safety = [CalibrationCase("s" + str(i), 0, None, True, True) for i in range(5)]
        self.assertFalse(calibration_report(ordinary)["advisory_threshold_met"])
        report = calibration_report(ordinary + safety)
        self.assertTrue(report["advisory_threshold_met"])
        self.assertFalse(report["production_approval"])
        broken = safety[:-1] + [CalibrationCase("bad", 0, 25, True, False)]
        self.assertFalse(calibration_report(ordinary + broken)["advisory_threshold_met"])

    def test_pending_is_not_silently_excluded_from_ordinary_calibration(self) -> None:
        ordinary = [CalibrationCase(str(i), 20, 20, False, False) for i in range(26)]
        pending = [CalibrationCase("p" + str(i), 20, None, False, True) for i in range(4)]
        safety = [CalibrationCase("s" + str(i), 0, None, True, True) for i in range(5)]
        self.assertFalse(calibration_report(ordinary + pending + safety)["advisory_threshold_met"])


if __name__ == "__main__":
    unittest.main()
