set -euo pipefail
export STAGING_WEB_URL=https://skillupshop.codistan.org
personas() {
  test "$1" = create || test "$1" = close
  tar czf - -C ops320 personas.mjs -C "$WORK" qa.json |
    remote "set -euo pipefail; cd /opt/skillup; api=\$(docker compose -f docker-compose.staging.yml ps -q api); test -n \"\$api\"; docker exec -i -e RUN320='$tag-$SHARD' --user node \"\$api\" sh -ec 'umask 077; mkdir -m700 $tmp-users; trap \"rm -rf $tmp-users\" EXIT; tar xzf - -C $tmp-users; node $tmp-users/personas.mjs $1 < $tmp-users/qa.json'"
}
if [ "${1:-}" = final ]; then
  if [ -f "$WORK/created" ]; then
    personas close
  fi
  exit 0
fi
node --input-type=module >"$WORK/qa.json" <<'JS'
import {randomInt,randomBytes} from "node:crypto";
process.stdout.write(JSON.stringify(["desktop","mobile"].map(mode=>({mode,phone:"+92399"+randomInt(1000000,10000000),password:randomBytes(36).toString("base64url")+"!9Yx"}))));
JS
personas create
touch "$WORK/created"
finish() {
  local ok=0
  if personas close || (sleep 3 && personas close); then rm -f "$WORK/created"; else ok=1; fi
  if [ "$ok" = 0 ]; then cleanup; fi
  if [ "$ok" = 1 ]; then echo "QA credential cleanup incomplete"; exit 1; fi
}
trap finish EXIT
cp ops320/views.mjs qa/staging-certification/phase-one-views.mjs
node qa/staging-certification/phase-one-views.mjs "$operation"
