"""Loopback-only HTTP adapter for synthetic V2 grading queue rehearsals."""

from __future__ import annotations

import json
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from uuid import UUID

from .written_queue_v2 import WrittenLease


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class SyntheticWrittenHttpQueue:
    def __init__(self, base_url: str, credential: str, *, enabled: bool = False) -> None:
        parsed = urlsplit(base_url)
        if (
            enabled is not True
            or parsed.scheme != "http"
            or parsed.hostname != "127.0.0.1"
            or parsed.username is not None
            or parsed.password is not None
            or parsed.port is None
            or parsed.path not in ("", "/")
            or parsed.query
            or parsed.fragment
            or len(credential) < 32
        ):
            raise ValueError("Unsafe synthetic written queue configuration.")
        self._base_url = base_url.rstrip("/")
        self._credential = credential
        self._opener = build_opener(ProxyHandler({}), _NoRedirect())

    def _request(self, path: str, payload: dict):
        request = Request(
            self._base_url + "/v1/internal/assessments/v2/written-jobs" + path,
            data=json.dumps(payload).encode("utf-8"),
            method="POST",
            headers={
                "Authorization": "Bearer " + self._credential,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        try:
            with self._opener.open(request, timeout=10) as response:
                if response.status == 204:
                    return None
                raw = response.read(8193)
                if len(raw) > 8192:
                    raise ValueError("Oversized synthetic queue response.")
                return json.loads(raw)
        except Exception:
            raise RuntimeError("Synthetic queue request failed.") from None

    def claim(self, *, lease_seconds: int) -> WrittenLease | None:
        result = self._request("/claim", {"leaseSeconds": lease_seconds})
        if result is None:
            return None
        if not isinstance(result, dict) or set(result) != {
            "attemptId", "leaseToken", "evaluatorVersion", "modelRevision"
        }:
            raise ValueError("Invalid synthetic lease.")
        try:
            attempt_id = str(UUID(result["attemptId"]))
            token = str(UUID(result["leaseToken"]))
            evaluator = result["evaluatorVersion"]
            model = result["modelRevision"]
            if not all(isinstance(value, str) and 1 <= len(value) <= 128
                       for value in (evaluator, model)):
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise ValueError("Invalid synthetic lease.") from None
        return WrittenLease(attempt_id, token, evaluator, model)

    def complete(self, lease: WrittenLease, scores: tuple[int, ...]) -> None:
        attempt = str(UUID(lease.attempt_id))
        result = self._request(
            f"/{attempt}/complete", {"leaseToken": lease.lease_token, "scores": list(scores)}
        )
        if result != {"attemptId": attempt, "state": "review"}:
            raise RuntimeError("Unconfirmed synthetic completion.")

    def fail(self, lease: WrittenLease, *, retryable: bool) -> None:
        attempt = str(UUID(lease.attempt_id))
        result = self._request(
            f"/{attempt}/fail", {"leaseToken": lease.lease_token, "retryable": retryable}
        )
        if result not in (
            {"attemptId": attempt, "state": "queued"},
            {"attemptId": attempt, "state": "exhausted"},
        ):
            raise RuntimeError("Unconfirmed synthetic failure transition.")
