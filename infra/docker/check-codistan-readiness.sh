#!/usr/bin/env bash
# Validate the resolved Compose graph using an empty env file and no real secrets.
set -euo pipefail
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
cp "$(dirname "$0")/docker-compose.codistan.yml" "$scratch/compose.yml"
cd "$scratch"
touch .env
export POSTGRES_USER=test POSTGRES_DB=test POSTGRES_PASSWORD=test
docker compose -f compose.yml config --format json > model.json
python3 - <<'PY'
import json
import sys

with open("model.json", encoding="utf-8") as stream:
    services = json.load(stream)["services"]


def ready(dependencies):
    api = dependencies.get("api", {})
    return api.get("condition") == "service_healthy" and api.get("restart") is True


worker = services["ai-worker"]
if not ready(worker["depends_on"]):
    sys.exit("worker must wait for API health and follow explicit API restarts")
if services["api"]["depends_on"]["postgres"]["condition"] != "service_healthy":
    sys.exit("API must wait for database readiness")
for invalid in ({}, {"api": {"condition": "service_started", "restart": True}},
                {"api": {"condition": "service_healthy", "restart": False}}):
    if ready(invalid):
        sys.exit("unsafe dependency accepted")
print("Codistan startup graph and all negative controls passed")
PY
