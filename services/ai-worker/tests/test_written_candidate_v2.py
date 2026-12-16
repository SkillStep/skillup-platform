from __future__ import annotations

import json
import unittest
from dataclasses import asdict

from skillup_ai_worker.errors import OutputValidationError
from skillup_ai_worker.rubric_v2 import CRITERIA
from skillup_ai_worker.written_candidate_v2 import prepare_written_candidate


class WrittenCandidateTests(unittest.TestCase):
    def test_advisory_only_even_without_flags(self) -> None:
        payload = {
            "criteria": {
                key: {"score": 3, "reason": "Synthetic private rationale"} for key in CRITERIA
            },
            "flags": [],
            "requires_review": False,
        }
        evidence = prepare_written_candidate(
            json.dumps(payload), evaluator_version="rubric-v2", model_revision="model-fixture"
        )
        self.assertEqual(evidence.scores, (3, 3, 3, 3, 3))
        self.assertTrue(evidence.requires_review)
        self.assertNotIn("Synthetic private rationale", repr(asdict(evidence)))

    def test_rejects_bad_revision_or_malformed_output(self) -> None:
        for version in ("", "invalid revision", "x" * 129):
            with self.assertRaises(OutputValidationError):
                prepare_written_candidate(
                    "{}", evaluator_version=version, model_revision="fixture"
                )
        with self.assertRaises(OutputValidationError):
            prepare_written_candidate(
                "{}", evaluator_version="rubric-v2", model_revision="fixture"
            )


if __name__ == "__main__":
    unittest.main()
