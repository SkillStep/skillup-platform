"""Offline advisory bridge; no provider calls, queue registration or learner grade writes."""

from __future__ import annotations

import re
from dataclasses import dataclass

from .errors import OutputValidationError
from .rubric_v2 import validate_rubric_candidate

_REVISION = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}")


@dataclass(frozen=True)
class WrittenCandidateEvidence:
    evaluator_version: str
    model_revision: str
    scores: tuple[int, ...]
    requires_review: bool = True


def prepare_written_candidate(
    content: str, *, evaluator_version: str, model_revision: str
) -> WrittenCandidateEvidence:
    """Validate offline model output; retain only bounded scores and pinned revisions.

    Raw output, rationales and learner responses are never returned or logged.
    Every result requires human review, even when the model reports no flags.
    The caller must separately enforce trusted provenance and privacy approvals.
    """
    if (
        not isinstance(evaluator_version, str)
        or not isinstance(model_revision, str)
        or not _REVISION.fullmatch(evaluator_version)
        or not _REVISION.fullmatch(model_revision)
    ):
        raise OutputValidationError("Invalid written candidate revision.")
    candidate = validate_rubric_candidate(content)
    return WrittenCandidateEvidence(evaluator_version, model_revision, candidate.scores)
