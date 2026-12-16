"""Offline aggregate calibration intake. No provider or database access.

Read a private approved/synthetic evidence pack from stdin. Never echo case
identifiers, scores, learner text or individual predictions.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from typing import Any

from .rubric_v2 import CalibrationCase, calibration_report

_MAX_BYTES = 1_000_000
_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}\Z")
_FIELDS = {"case_id", "human_scores", "candidate_total", "must_review", "candidate_requires_review"}


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Invalid calibration evidence.")
        result[key] = value
    return result


def _reject_constant(_value: str) -> Any:
    raise ValueError("Invalid calibration evidence.")


def evaluate_pack(raw: bytes) -> dict[str, Any]:
    if not isinstance(raw, bytes) or not 1 <= len(raw) <= _MAX_BYTES:
        raise ValueError("Invalid calibration evidence.")
    try:
        pack = json.loads(raw, object_pairs_hook=_unique, parse_constant=_reject_constant)
        if not isinstance(pack, dict) or set(pack) != {
            "schema_version", "model_revision", "evaluator_version", "cases"
        }:
            raise ValueError()
        if type(pack["schema_version"]) is not int or pack["schema_version"] != 1:
            raise ValueError()
        for key in ("model_revision", "evaluator_version"):
            if not isinstance(pack[key], str) or not _TOKEN.fullmatch(pack[key]):
                raise ValueError()
        if not isinstance(pack["cases"], list) or not 1 <= len(pack["cases"]) <= 1000:
            raise ValueError()
        cases = []
        for entry in pack["cases"]:
            if not isinstance(entry, dict) or set(entry) != _FIELDS:
                raise ValueError()
            identifier = entry["case_id"]
            if not isinstance(identifier, str) or not _TOKEN.fullmatch(identifier):
                raise ValueError()
            scores = entry["human_scores"]
            if (
                not isinstance(scores, list) or len(scores) != 2
                or any(type(score) is not int or not 0 <= score <= 25 for score in scores)
                or abs(scores[0] - scores[1]) > 2
            ):
                raise ValueError()
            cases.append(CalibrationCase(
                case_id=identifier,
                human_total=(sum(scores) + 1) // 2,
                candidate_total=entry["candidate_total"],
                must_review=entry["must_review"],
                candidate_requires_review=entry["candidate_requires_review"],
            ))
        report = calibration_report(cases)
        return {
            "evidence_sha256": hashlib.sha256(raw).hexdigest(),
            "model_revision": pack["model_revision"],
            "evaluator_version": pack["evaluator_version"],
            **report,
        }
    except (ValueError, TypeError, KeyError, UnicodeError, RecursionError):
        raise ValueError("Invalid calibration evidence.") from None


def main() -> int:
    try:
        print(json.dumps(evaluate_pack(sys.stdin.buffer.read(_MAX_BYTES + 1)), sort_keys=True))
        return 0
    except ValueError:
        print("Calibration evidence rejected.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
