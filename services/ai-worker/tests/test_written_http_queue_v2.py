from __future__ import annotations

import unittest
from unittest.mock import patch

from skillup_ai_worker.written_http_queue_v2 import SyntheticWrittenHttpQueue
from skillup_ai_worker.written_queue_v2 import WrittenLease

ID = "e8007c13-8e30-432e-91b4-bb82ab3ae993"
CREDENTIAL = "synthetic-fixture-worker-credential"


class SyntheticHttpQueueTests(unittest.TestCase):
    def test_refuses_live_or_implicit_configuration(self) -> None:
        for url in ("https://example.com", "http://example.com:3000", "http://127.0.0.1"):
            with self.assertRaises(ValueError):
                SyntheticWrittenHttpQueue(url, CREDENTIAL, enabled=True)
        with self.assertRaises(ValueError):
            SyntheticWrittenHttpQueue("http://127.0.0.1:3000", CREDENTIAL)

    def test_only_sends_lease_metadata_and_criteria(self) -> None:
        queue = SyntheticWrittenHttpQueue("http://127.0.0.1:3000", CREDENTIAL, enabled=True)
        fixture = WrittenLease(ID, ID, "rubric-fixture", "model-fixture")
        with patch.object(queue, "_request") as request:
            request.return_value = {
                "attemptId": ID, "leaseToken": ID,
                "evaluatorVersion": fixture.evaluator_version,
                "modelRevision": fixture.model_revision,
            }
            self.assertEqual(queue.claim(lease_seconds=120), fixture)
            request.return_value = {"attemptId": ID, "state": "review"}
            queue.complete(fixture, (1, 2, 3, 4, 5))
            request.assert_called_with(
                f"/{ID}/complete", {"leaseToken": ID, "scores": [1, 2, 3, 4, 5]}
            )
            request.return_value = {"attemptId": ID, "state": "exhausted"}
            queue.fail(fixture, retryable=False)
            request.assert_called_with(f"/{ID}/fail", {"leaseToken": ID, "retryable": False})


if __name__ == "__main__":
    unittest.main()
