"""Isolated V2 queue adapter contract. Never registered in the live worker.

Only synthetic evaluator fixtures are supported here. No learner payload is
requested, sent to a provider, printed, or persisted by this adapter.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Protocol

from .errors import OutputValidationError
from .written_candidate_v2 import prepare_written_candidate


@dataclass(frozen=True)
class WrittenLease:
    attempt_id: str
    lease_token: str
    evaluator_version: str
    model_revision: str


class WrittenQueue(Protocol):
    def claim(self, *, lease_seconds: int) -> WrittenLease | None: ...

    def complete(self, lease: WrittenLease, scores: tuple[int, ...]) -> None: ...

    def fail(self, lease: WrittenLease, *, retryable: bool) -> None: ...


def run_synthetic_written_once(
    queue: WrittenQueue,
    evaluate_fixture: Callable[[WrittenLease], str],
    *,
    enabled: bool = False,
    lease_seconds: int = 120,
) -> bool:
    """Claim, validate and persist advisory evidence through a restricted adapter.

    Caller supplies a synthetic-only queue and evaluator; live provider dispatch
    requires separate privacy, calibration, cost and authorization gates.
    A completion transport failure is deliberately not treated as a failed grade:
    the lease expires or the caller reconciles the committed evidence.
    """
    if enabled is not True:
        return False
    if type(lease_seconds) is not int or not 10 <= lease_seconds <= 300:
        raise ValueError("Invalid V2 lease duration.")
    lease = queue.claim(lease_seconds=lease_seconds)
    if lease is None:
        return False
    try:
        result = prepare_written_candidate(
            evaluate_fixture(lease),
            evaluator_version=lease.evaluator_version,
            model_revision=lease.model_revision,
        )
    except OutputValidationError:
        queue.fail(lease, retryable=False)
        return True
    except Exception:
        queue.fail(lease, retryable=True)
        return True
    queue.complete(lease, result.scores)
    return True
