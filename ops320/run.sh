set -euo pipefail
source ops320/ssh.sh
tag="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ "$tag" =~ ^[0-9]+-[0-9]+$ ]]
tmp="/dev/shm/skillup-sandbox-$tag"
export WORK="/dev/shm/skillup-sandbox-$tag"
mkdir -m700 "$WORK"
cleanup(){
  local failed=0
  if [ -f "$WORK/created" ]; then personas close || failed=1; fi
  rm -rf -- "$WORK"
  rm -f "$STAGING_SSH_KEY_FILE" "$STAGING_SSH_KNOWN_HOSTS_FILE"
  if [ "$failed" = 1 ]; then echo "Cleanup requires attention"; exit 1; fi
}
trap cleanup EXIT
remote bash -s -- "$EXPECTED" <ops320/guard.sh
export STAGING_WEB_URL=https://skillupshop.codistan.org
personas() {
  test "$1" = create || test "$1" = close
  tar czf - -C ops320 personas.mjs -C "$WORK" qa.json |
    remote "set -euo pipefail; cd /opt/skillup; api=\$(docker compose -f docker-compose.staging.yml ps -q api); test -n \"\$api\"; docker exec -i -e RUN320='$tag' --user node \"\$api\" sh -ec 'umask 077; mkdir -m700 $tmp-users; trap \"rm -rf $tmp-users\" EXIT; tar xzf - -C $tmp-users; node $tmp-users/personas.mjs $1 < $tmp-users/qa.json'"
}
node --input-type=module >"$WORK/qa.json" <<'JS'
import {randomInt,randomBytes} from "node:crypto";
process.stdout.write(JSON.stringify(["desktop-monthly","desktop-yearly","mobile-monthly","mobile-yearly"].map(mode=>({mode,phone:"+92399"+randomInt(1000000,10000000),password:randomBytes(36).toString("base64url")+"!9Yx"}))));
JS
personas create

touch "$WORK/created"
cp ops320/verify.mjs qa/staging-certification/verify.mjs
node qa/staging-certification/verify.mjs
