#!/usr/bin/env python3
"""Codistan staging remaining expansion QA. Never prints private evaluators or secrets."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import uuid
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ORIGIN = "https://skillupshop.codistan.org"
API = "http://127.0.0.1:4020"
PG_CONTAINER = os.environ["PG_CONTAINER"]
PGUSER = os.environ["PGUSER"]
PGDATABASE = os.environ["PGDATABASE"]
PGPASSWORD = os.environ["PGPASSWORD"]


class Api:
    def __init__(self) -> None:
        self.cookie = ""

    def _store_cookies(self, headers: Any) -> None:
        raw = headers.get_all("Set-Cookie") if hasattr(headers, "get_all") else None
        if not raw:
            single = headers.get("Set-Cookie")
            raw = [single] if single else []
        parts = []
        for item in raw:
            parts.append(item.split(";", 1)[0])
        if parts:
            self.cookie = "; ".join(parts)

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        origin: bool = True,
    ) -> tuple[int, Any]:
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {"accept": "application/json"}
        if origin:
            headers["origin"] = ORIGIN
        if self.cookie:
            headers["cookie"] = self.cookie
        if body is not None:
            headers["content-type"] = "application/json"
        req = Request(API + path, data=data, headers=headers, method=method)
        try:
            with urlopen(req, timeout=20) as res:
                self._store_cookies(res.headers)
                raw = res.read().decode("utf-8")
                return res.status, json.loads(raw) if raw else None
        except HTTPError as err:
            self._store_cookies(err.headers)
            raw = err.read().decode("utf-8")
            try:
                parsed = json.loads(raw) if raw else None
            except json.JSONDecodeError:
                parsed = {"error": "non_json"}
            return err.code, parsed


def psql(sql: str) -> str:
    env = os.environ.copy()
    env["PGPASSWORD"] = PGPASSWORD
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-e",
            "PGPASSWORD",
            "-i",
            PG_CONTAINER,
            "psql",
            "-U",
            PGUSER,
            "-d",
            PGDATABASE,
            "-v",
            "ON_ERROR_STOP=1",
            "-Atq",
        ],
        input=sql,
        text=True,
        capture_output=True,
        check=False,
        env=env,
    )
    if result.returncode != 0:
        raise RuntimeError("psql failed")
    return result.stdout.strip()


def login(phone: str) -> Api:
    api = Api()
    status, body = api.request("POST", "/v1/auth/otp/start", {"identity": phone})
    if status != 202 or not isinstance(body, dict) or "challengeId" not in body:
        raise RuntimeError(f"otp start failed {status}")
    status, _ = api.request(
        "POST",
        "/v1/auth/otp/verify",
        {"challengeId": body["challengeId"], "code": "1234"},
    )
    if status != 200:
        raise RuntimeError(f"otp verify failed {status}")
    return api


def leak_scan(value: Any, path: str = "$") -> list[str]:
    banned = {
        "evaluation",
        "privateEvaluation",
        "correctOptionKeys",
        "private_payload",
        "privatePayload",
        "correctOrder",
        "correctPairs",
    }
    leaks: list[str] = []
    if isinstance(value, list):
        for i, item in enumerate(value):
            leaks.extend(leak_scan(item, f"{path}[{i}]"))
    elif isinstance(value, dict):
        for key, item in value.items():
            if key in banned:
                leaks.append(f"{path}.{key}")
            leaks.extend(leak_scan(item, f"{path}.{key}"))
    return leaks


def evaluator(slot_id: str, variant_id: str) -> dict[str, Any]:
    raw = psql(
        "select private_payload::text from v2x_evaluators "
        f"where slot_id = '{slot_id}' and variant_id = '{variant_id}' limit 1;"
    )
    if not raw:
        raise RuntimeError("evaluator missing")
    payload = json.loads(raw)
    evaluation = payload.get("evaluation", payload)
    if not isinstance(evaluation, dict):
        raise RuntimeError("evaluator shape invalid")
    return evaluation


def correct_response(definition: dict[str, Any], evaluation: dict[str, Any]) -> dict[str, Any]:
    kind = definition["type"]
    if kind == "choice":
        return {"type": "choice", "selected": list(evaluation["correctOptionKeys"])}
    if kind == "ordering":
        return {"type": "ordering", "ordered": list(evaluation["correctOrder"])}
    if kind == "matching":
        return {"type": "matching", "matches": list(evaluation["correctPairs"])}
    if kind == "numeric":
        return {
            "type": "numeric",
            "value": str(evaluation["expected"]),
            "unit": evaluation["unit"],
        }
    if kind == "written":
        return {
            "type": "written",
            "value": "Restate the task, apply the taught checklist, and verify the result.",
        }
    raise RuntimeError("unsupported item type")


def wrong_response(definition: dict[str, Any], evaluation: dict[str, Any]) -> dict[str, Any]:
    kind = definition["type"]
    if kind == "choice":
        correct = set(evaluation["correctOptionKeys"])
        options = [opt["id"] for opt in definition["options"]]
        wrong = [key for key in options if key not in correct]
        if not wrong:
            wrong = options[:1]
        return {"type": "choice", "selected": [wrong[0]]}
    if kind == "ordering":
        ordered = list(evaluation["correctOrder"])
        ordered = list(reversed(ordered))
        return {"type": "ordering", "ordered": ordered}
    if kind == "matching":
        pairs = list(evaluation["correctPairs"])
        rotated = pairs[1:] + pairs[:1]
        return {
            "type": "matching",
            "matches": [
                {"leftKey": left["leftKey"], "rightKey": right["rightKey"]}
                for left, right in zip(pairs, rotated, strict=True)
            ],
        }
    if kind == "numeric":
        return {"type": "numeric", "value": "0", "unit": evaluation["unit"]}
    raise RuntimeError("cannot invert item type")


def submit(api: Api, run: dict[str, Any], response: dict[str, Any]) -> dict[str, Any]:
    nxt = run["next"]
    status, body = api.request(
        "POST",
        f"/v1/assessments/expansion/runs/{run['runId']}/submissions",
        {
            "slotId": nxt["slotId"],
            "variantId": nxt["variantId"],
            "requestKey": str(uuid.uuid4()),
            "response": response,
        },
    )
    if status != 200:
        raise RuntimeError(f"submit failed {status}")
    if leak_scan(body):
        raise RuntimeError("submit receipt leaked private fields")
    return body


def start_module(api: Api, module_id: str) -> tuple[int, Any]:
    return api.request(
        "POST",
        f"/v1/assessments/expansion/modules/{module_id}/runs",
        {"locale": "en"},
    )


def first_module(api: Api, slug: str) -> dict[str, Any]:
    status, body = api.request(
        "GET", f"/v1/assessments/expansion/courses/{slug}?locale=en"
    )
    if status != 200 or not body or not body.get("modules"):
        raise RuntimeError(f"course projection failed {slug} {status}")
    if leak_scan(body):
        raise RuntimeError("course projection leaked private fields")
    return body["modules"][0]


def complete_module(learner: Api, reviewer: Api, module_id: str) -> dict[str, Any]:
    status, run = start_module(learner, module_id)
    if status != 200:
        raise RuntimeError(f"pass start failed {status}")
    pending_attempt = None
    written_pending = False
    for _ in range(40):
        if run.get("state") == "passed":
            break
        nxt = run.get("next")
        if not nxt:
            break
        evaluation = evaluator(nxt["slotId"], nxt["variantId"])
        receipt = submit(learner, run, correct_response(nxt["definition"], evaluation))
        if receipt.get("state") == "pending":
            written_pending = True
            status, queue = reviewer.request("GET", "/v1/assessments/expansion/reviews")
            if status != 200 or not queue:
                raise RuntimeError("review queue empty after written submit")
            pending_attempt = queue[0]["attemptId"]
            learner_detail = learner.request(
                "GET", f"/v1/assessments/expansion/reviews/{pending_attempt}"
            )
            if learner_detail[0] != 404:
                raise RuntimeError("learner review detail was not denied")
            status, detail = reviewer.request(
                "GET", f"/v1/assessments/expansion/reviews/{pending_attempt}"
            )
            if status != 200:
                raise RuntimeError("reviewer detail failed")
            status, settled = reviewer.request(
                "POST",
                f"/v1/assessments/expansion/reviews/{pending_attempt}/settle",
                {
                    "evaluatorVersion": detail["evaluatorVersion"],
                    "criteria": {
                        "accuracy": 5,
                        "reasoning": 5,
                        "completeness": 5,
                        "practical_relevance": 5,
                        "clarity": 5,
                    },
                },
            )
            if status != 200 or settled.get("awardedPoints") != 25:
                raise RuntimeError("written settlement failed")
        status, run = learner.request(
            "GET", f"/v1/assessments/expansion/runs/{run['runId']}"
        )
        if status != 200:
            raise RuntimeError("run reread failed")
        if leak_scan(run):
            raise RuntimeError("run leaked private fields")
    score = (run or {}).get("score") or {}
    return {
        "state": run.get("state"),
        "passed": score.get("passed"),
        "scoreOutOf100": score.get("scoreOutOf100"),
        "writtenPendingObserved": written_pending,
        "complete": score.get("complete"),
    }


def lock_module(learner: Api, module_id: str) -> dict[str, Any]:
    status, run = start_module(learner, module_id)
    if status != 200:
        raise RuntimeError(f"lock start failed {status}")
    if run.get("state") == "locked":
        unlock_at = run.get("unlockAt")
        restart_status, restart = start_module(learner, module_id)
        return {
            "alreadyLocked": True,
            "state": run.get("state"),
            "unlockAtPresent": bool(unlock_at),
            "restartStatus": restart_status,
            "restartState": None if not isinstance(restart, dict) else restart.get("state"),
        }
    nxt = run.get("next")
    if not nxt or nxt["definition"]["type"] == "written":
        raise RuntimeError("lock module did not start on an objective item")
    evaluation = evaluator(nxt["slotId"], nxt["variantId"])
    first = submit(learner, run, wrong_response(nxt["definition"], evaluation))
    status, run = learner.request("GET", f"/v1/assessments/expansion/runs/{run['runId']}")
    nxt = run["next"]
    evaluation = evaluator(nxt["slotId"], nxt["variantId"])
    second = submit(learner, run, wrong_response(nxt["definition"], evaluation))
    status, locked = learner.request("GET", f"/v1/assessments/expansion/runs/{run['runId']}")
    restart_status, restart = start_module(learner, module_id)
    return {
        "firstState": first.get("state"),
        "secondState": second.get("state"),
        "runState": locked.get("state"),
        "unlockAtPresent": bool(locked.get("unlockAt")),
        "restartStatus": restart_status,
        "restartState": None if not isinstance(restart, dict) else restart.get("state"),
        "restartUnlockAtPresent": None
        if not isinstance(restart, dict)
        else bool(restart.get("unlockAt")),
    }


def grant_checks(learner: Api, module_id: str) -> dict[str, Any]:
    user_id = psql(
        "select user_id::text from user_phone_identities "
        "where phone_normalized = '+923990000004' limit 1;"
    )
    bank_id = psql(
        "select b.id::text from v2x_banks b "
        "join learning_module_versions mv on mv.id = b.module_version_id "
        f"where mv.module_id = '{module_id}' and b.state = 'frozen' limit 1;"
    )
    if not user_id or not bank_id:
        raise RuntimeError("grant target missing")
    original = psql(
        "select json_build_object('expires_at', expires_at, 'revoked_at', revoked_at)::text "
        f"from v2x_grants where user_id = '{user_id}' and bank_id = '{bank_id}';"
    )
    if not original:
        raise RuntimeError("grant row missing")
    try:
        psql(
            "update v2x_grants set revoked_at = clock_timestamp() "
            f"where user_id = '{user_id}' and bank_id = '{bank_id}';"
        )
        revoked_status, _ = start_module(learner, module_id)
        psql(
            "update v2x_grants set revoked_at = null, "
            "expires_at = clock_timestamp() - interval '1 second' "
            f"where user_id = '{user_id}' and bank_id = '{bank_id}';"
        )
        expired_status, _ = start_module(learner, module_id)
    finally:
        psql(
            "update v2x_grants set revoked_at = null, "
            "expires_at = clock_timestamp() + interval '30 days' "
            f"where user_id = '{user_id}' and bank_id = '{bank_id}';"
        )
    restored_status, restored = start_module(learner, module_id)
    access = psql(
        "select count(*)::int from v2x_banks b "
        "join user_phone_identities ph on ph.phone_normalized = '+923990000004' "
        "where v2x_has_access(ph.user_id, b.id);"
    )
    return {
        "revokedStart": revoked_status,
        "expiredStart": expired_status,
        "restoredStart": restored_status,
        "restoredState": None if not isinstance(restored, dict) else restored.get("state"),
        "qaLearnerAccess": int(access),
    }


def main() -> int:
    if os.environ.get("APP_ENV") != "staging" or PGDATABASE != "skillup_staging":
        raise RuntimeError("refusing non-staging QA")
    learner = login("03990000004")
    reviewer = login("03990000005")
    negative = login("03990000006")
    learner_queue_status, learner_queue = learner.request(
        "GET", "/v1/assessments/expansion/reviews"
    )
    reviewer_queue_status, reviewer_queue = reviewer.request(
        "GET", "/v1/assessments/expansion/reviews"
    )
    pass_module = first_module(learner, "prompt-engineering-generative-ai")
    lock_module_row = first_module(learner, "sales-client-negotiation")
    grant_module = first_module(learner, "cybersecurity-digital-safety")
    negative_course_status, negative_course = negative.request(
        "GET",
        "/v1/assessments/expansion/courses/prompt-engineering-generative-ai?locale=en",
    )
    negative_start, _ = start_module(negative, pass_module["moduleId"])
    report = {
        "learnerReviewQueue": {
            "http": learner_queue_status,
            "size": 0 if not isinstance(learner_queue, list) else len(learner_queue),
        },
        "reviewerReviewQueueBefore": {
            "http": reviewer_queue_status,
            "size": 0 if not isinstance(reviewer_queue, list) else len(reviewer_queue),
        },
        "negativeCourse": {
            "http": negative_course_status,
            "modules": 0
            if not isinstance(negative_course, dict)
            else len(negative_course.get("modules") or []),
        },
        "negativeStart": negative_start,
        "pass": complete_module(learner, reviewer, pass_module["moduleId"]),
        "lock": lock_module(learner, lock_module_row["moduleId"]),
        "grants": grant_checks(learner, grant_module["moduleId"]),
    }
    print(json.dumps(report, indent=2))
    ok = (
        report["learnerReviewQueue"]["http"] == 200
        and report["learnerReviewQueue"]["size"] == 0
        and report["negativeStart"] == 404
        and report["pass"]["state"] == "passed"
        and report["pass"]["passed"] is True
        and (report["pass"]["scoreOutOf100"] or 0) >= 70
        and report["pass"]["writtenPendingObserved"] is True
        and report["lock"]["runState"] == "locked"
        and report["lock"]["unlockAtPresent"] is True
        and report["lock"]["restartState"] == "locked"
        and report["grants"]["revokedStart"] == 404
        and report["grants"]["expiredStart"] == 404
        and report["grants"]["restoredStart"] == 200
        and report["grants"]["qaLearnerAccess"] == 60
    )
    return 0 if ok else 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"fatal": str(exc)}))
        sys.exit(1)
