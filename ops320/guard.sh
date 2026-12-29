set -euo pipefail
umask 077
cd /opt/skillup
EXPECTED_RELEASE=$1
export EXPECTED_RELEASE
compose() { docker compose -f docker-compose.staging.yml "$@"; }
for endpoint in http://127.0.0.1:4020/v1/ready http://127.0.0.1:3020/api/health; do
  curl --fail --silent --show-error --max-time 10 "$endpoint" |
    python3 -c 'import json,os,sys; j=json.load(sys.stdin); assert j["status"]=="ok" and j["releaseSha"]==os.environ["EXPECTED_RELEASE"]'
done
api_id="$(compose ps -q api)"
web_id="$(compose ps -q web)"
test -n "$api_id" && test -n "$web_id"
test "$(docker inspect -f '{{.Config.Image}}' "$api_id")" = "ghcr.io/skillstep/skillup-platform-api:$EXPECTED_RELEASE"
test "$(docker inspect -f '{{.Config.Image}}' "$web_id")" = "ghcr.io/skillstep/skillup-platform-web:$EXPECTED_RELEASE"
test "$(docker exec --user node "$api_id" node -p "process.env.APP_ENV==='staging' && process.env.PUBLIC_APP_URL==='https://skillupshop.codistan.org' && new URL(process.env.DATABASE_URL).pathname==='/skillup_staging'")" = true
