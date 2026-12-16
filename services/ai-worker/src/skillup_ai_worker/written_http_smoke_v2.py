"""Synthetic HTTP smoke entrypoint. No real learner data or provider calls."""

from __future__ import annotations

import json
import os

from .rubric_v2 import CRITERIA
from .written_http_queue_v2 import SyntheticWrittenHttpQueue
from .written_queue_v2 import run_synthetic_written_once


def main() -> int:
    if os.getenv("CI") != "true" or os.getenv("APP_ENV") != "test":
        raise RuntimeError("Synthetic CI only.")
    queue = SyntheticWrittenHttpQueue(
        os.environ["V2_SYNTHETIC_QUEUE_URL"],
        os.environ["V2_SYNTHETIC_QUEUE_CREDENTIAL"],
        enabled=True,
    )
    output = json.dumps({
        "criteria": {key: {"score": 3, "reason": "Synthetic fixture only"} for key in CRITERIA},
        "flags": [],
        "requires_review": False,
    })
    if not run_synthetic_written_once(queue, lambda _lease: output, enabled=True):
        raise RuntimeError("Missing synthetic written job.")
    if run_synthetic_written_once(queue, lambda _lease: output, enabled=True):
        raise RuntimeError("Unexpected duplicate synthetic written job.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
