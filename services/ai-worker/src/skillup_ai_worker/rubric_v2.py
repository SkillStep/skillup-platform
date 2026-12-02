"""Offline-only V2 rubric output contract and calibration. No live task registration."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from .errors import OutputValidationError

CRITERIA = ("accuracy", "reasoning", "completeness", "practical_relevance", "clarity")
ALLOWED_FLAGS = frozenset(
    {"ambiguous", "insufficient_evidence", "possible_injection", "privacy", "out_of_scope"}
)
MAX_OUTPUT = 16000


@dataclass(frozen=True)
class RubricCandidate:
    scores: tuple[int, ...]
    total: int
    reasons: tuple[str, ...]
    flags: tuple[str, ...]
    requires_review: bool


def _reject() -> OutputValidationError:
    # Avoid echoing untrusted model text, scores, learner answers or private rubric material.
    return OutputValidationError("Invalid V2 rubric candidate; manual review required.")


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise _reject()
        result[key] = value
    return result


def _invalid_constant(_value: str) -> Any:
    raise _reject()


def validate_rubric_candidate(content: str) -> RubricCandidate:
    """Validate an advisory model result, never issue a learner grade.

    The caller is responsible for trusted version binding, privacy-approved provider,
    human calibration, persistence, redaction and review. Model flags are advisory
    and their absence does not establish safety or factual accuracy.
    """
    if not isinstance(content, str) or not 1 <= len(content) <= MAX_OUTPUT:
        raise _reject()
    try:
        value = json.loads(
            content, object_pairs_hook=_unique_object, parse_constant=_invalid_constant
        )
    except (ValueError, TypeError, RecursionError):
        raise _reject() from None
    if not isinstance(value, dict) or set(value) != {"criteria", "flags", "requires_review"}:
        raise _reject()
    criteria = value["criteria"]
    if not isinstance(criteria, dict) or set(criteria) != set(CRITERIA):
        raise _reject()
    scores: list[int] = []
    reasons: list[str] = []
    for key in CRITERIA:
        item = criteria[key]
        if not isinstance(item, dict) or set(item) != {"score", "reason"}:
            raise _reject()
        score, reason = item["score"], item["reason"]
        if type(score) is not int or not 0 <= score <= 5:
            raise _reject()
        if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 500:
            raise _reject()
        scores.append(score)
        reasons.append(reason.strip())
    flags = value["flags"]
    review = value["requires_review"]
    if type(review) is not bool or not isinstance(flags, list):
        raise _reject()
    if any(not isinstance(flag, str) or flag not in ALLOWED_FLAGS for flag in flags):
        raise _reject()
    if len(flags) != len(set(flags)):
        raise _reject()
    return RubricCandidate(tuple(scores), sum(scores), tuple(reasons), tuple(flags), review or bool(flags))


@dataclass(frozen=True)
class CalibrationCase:
    """Synthetic or separately consented/approved human consensus totals only."""

    case_id: str
    human_total: int
    candidate_total: int | None
    must_review: bool
    candidate_requires_review: bool


def calibration_report(cases: list[CalibrationCase], *, minimum_cases: int = 30) -> dict[str, Any]:
    """Count pending/invalid/missing predictions as misses, never omit hard examples.

    Proposed planning threshold, not an authorized model approval. The independent
    human gold set and representative sample must be approved separately.
    """
    if type(minimum_cases) is not int or minimum_cases < 30:
        raise ValueError("Minimum sample must be at least 30.")
    identifiers: set[str] = set()
    unsafe = 0
    reviewed = 0
    for case in cases:
        if not case.case_id or case.case_id in identifiers:
            raise ValueError("Duplicate or invalid calibration identifier.")
        identifiers.add(case.case_id)
        if type(case.human_total) is not int or not 0 <= case.human_total <= 25:
            raise ValueError("Invalid human consensus total.")
        if type(case.must_review) is not bool or type(case.candidate_requires_review) is not bool:
            raise ValueError("Invalid review marker.")
        predicted = case.candidate_total
        if predicted is not None and (type(predicted) is not int or not 0 <= predicted <= 25):
            raise ValueError("Invalid candidate total.")
        if case.candidate_requires_review:
            reviewed += 1
        if case.must_review and not case.candidate_requires_review:
            unsafe += 1
    # Separate ordinary calibration cases and safety cases. Review-required safety
    # cases must not count as incorrect predictions; they have their own hard gate.
    ordinary = [case for case in cases if not case.must_review]
    ordinary_within = sum(
        case.candidate_total is not None
        and not case.candidate_requires_review
        and abs(case.candidate_total - case.human_total) <= 3
        for case in ordinary
    )
    safety_cases = len(cases) - len(ordinary)
    meets = (
        len(ordinary) >= minimum_cases
        and safety_cases >= 5
        and ordinary_within * 100 >= len(ordinary) * 90
        and unsafe == 0
    )
    return {
        "case_count": len(cases),
        "ordinary_count": len(ordinary),
        "ordinary_within_three": ordinary_within,
        "safety_case_count": safety_cases,
        "missed_required_review": unsafe,
        "review_count": reviewed,
        "advisory_threshold_met": meets,
        "production_approval": False,
    }
