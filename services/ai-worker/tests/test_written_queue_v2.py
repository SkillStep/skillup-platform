from __future__ import annotations

import json
import unittest
from unittest.mock import Mock

from skillup_ai_worker.rubric_v2 import CRITERIA
from skillup_ai_worker.written_queue_v2 import WrittenLease, run_synthetic_written_once


class WrittenQueueTests(unittest.TestCase):
    def setUp(self) -> None:
        self.lease = WrittenLease("fixture-attempt", "fixture-lease", "rubric-v2", "fixture-model")
        self.queue = Mock()
        self.queue.claim.return_value = self.lease
        self.evaluate = Mock(
            return_value=json.dumps({
                "criteria": {key: {"score": 3, "reason": "Synthetic only"} for key in CRITERIA},
                "flags": [],
                "requires_review": False,
            })
        )

    def test_disabled_does_not_claim_or_evaluate(self) -> None:
        self.assertFalse(run_synthetic_written_once(self.queue, self.evaluate))
        self.queue.claim.assert_not_called()
        self.evaluate.assert_not_called()

    def test_success_persists_only_scores_and_lease(self) -> None:
        self.assertTrue(run_synthetic_written_once(self.queue, self.evaluate, enabled=True))
        self.queue.complete.assert_called_once_with(self.lease, (3, 3, 3, 3, 3))
        self.queue.fail.assert_not_called()

    def test_invalid_output_goes_to_manual_fallback(self) -> None:
        self.evaluate.return_value = "{}"
        self.assertTrue(run_synthetic_written_once(self.queue, self.evaluate, enabled=True))
        self.queue.fail.assert_called_once_with(self.lease, retryable=False)
        self.queue.complete.assert_not_called()

    def test_transient_evaluator_error_is_retried_without_private_text(self) -> None:
        self.evaluate.side_effect = RuntimeError("Synthetic private content")
        self.assertTrue(run_synthetic_written_once(self.queue, self.evaluate, enabled=True))
        self.queue.fail.assert_called_once_with(self.lease, retryable=True)

    def test_ambiguous_completion_does_not_fail_or_double_submit(self) -> None:
        self.queue.complete.side_effect = RuntimeError("Synthetic transport error")
        with self.assertRaises(RuntimeError):
            run_synthetic_written_once(self.queue, self.evaluate, enabled=True)
        self.queue.fail.assert_not_called()
        self.queue.complete.assert_called_once()

    def test_empty_queue_does_not_evaluate(self) -> None:
        self.queue.claim.return_value = None
        self.assertFalse(run_synthetic_written_once(self.queue, self.evaluate, enabled=True))
        self.evaluate.assert_not_called()


if __name__ == "__main__":
    unittest.main()
