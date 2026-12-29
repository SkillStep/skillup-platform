set -euo pipefail
source ops320/ssh.sh
tag="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ "$tag" =~ ^[0-9]+-[0-9]+$ ]]
tmp="/dev/shm/skillup-320-$tag"
test "$EXPECTED" = '4d6080a9a7064832f71ddc890e11e7136f6862d6'
base=https://skillupshop.codistan.org
for uri in /api/health /api/v1/health; do
  curl -fsS --max-time 15 "$base$uri" | jq -e --arg sha "$EXPECTED" '.status=="ok" and .releaseSha==$sha' >/dev/null
done
remote bash -s -- "$EXPECTED" <ops320/guard.sh
case "$1" in
  init)
    remote "set -eu; umask 077; mkdir -m 700 $tmp; cd $tmp; openssl req -x509 -newkey rsa:3072 -nodes -subj /CN=skillup-stage-transfer-$tag -days 1 -keyout key -out cert 2>/dev/null; cat cert" >"$RUNNER_TEMP/recipient.pem"
    openssl x509 -in "$RUNNER_TEMP/recipient.pem" -noout -checkend 60
    echo "recipient=$(base64 -w0 "$RUNNER_TEMP/recipient.pem")" >>"$GITHUB_OUTPUT"
    ;;
  rehearse|apply|check)
    operation="$1"
    export WORK="/dev/shm/qa320-$tag"
    mkdir -m700 "$WORK" "$WORK/bank"
    cleanup() {
      rm -rf -- "$WORK"
      rm -f "$STAGING_SSH_KEY_FILE" "$STAGING_SSH_KNOWN_HOSTS_FILE"
    }
    trap cleanup EXIT
    remote "set -eu; cd $tmp; openssl cms -decrypt -binary -inform DER -inkey key -recip cert" <"$RUNNER_TEMP/sealed.cms" >"$WORK/authenticated.tgz"
    tar xzf "$WORK/authenticated.tgz" --no-same-owner -C "$WORK/bank"
    node tools/phase-one-plan.mjs "$WORK/bank" >/dev/null
    node --input-type=module <<'JS'
import {loadBank} from "./tools/level-practice-scope.mjs";
const full=loadBank(process.env.WORK+"/bank",false);
if(full.digest!=="e327786f475d563526b82f06449b38354dd1c77647717ccf87b5bb8b6d3a15cb"||full.levels.length!==258)throw Error("Full digest mismatch");
console.log("Full ten-skill source and presentation match: 258 levels and 2580 distinct questions");
JS
    echo "Source integrity passed for the retained six-skill set"
    if [ "$operation" != rehearse ]; then source ops320/auth.sh; fi
    if [ "$operation" != check ]; then
      cp tools/level-practice-{scope,preflight}.mjs tools/sql/level-practice-audit.sql ops320/catalog.mjs "$WORK/"
      tar czf - -C "$WORK" bank catalog.mjs level-practice-scope.mjs level-practice-preflight.mjs level-practice-audit.sql |
        remote "set -euo pipefail; cd /opt/skillup; api=\$(docker compose -f docker-compose.staging.yml ps -q api); test -n \"\$api\"; docker exec -i -e RUN320='$tag' --user node \"\$api\" sh -ec 'umask 077; mkdir -m700 $tmp; trap \"rm -rf $tmp\" EXIT; cd $tmp; tar xzf -; node ./catalog.mjs $operation'"
    fi
    if [ "$operation" != rehearse ]; then
      { cat ops320/guard.sh; echo 'docker exec -i --user node -e "EXPECTED_RELEASE=$EXPECTED_RELEASE" "$api_id" node --input-type=module - <<'"'"'NODE'"'"''; cat ops320/check.mjs; echo NODE; } | remote bash -s -- "$EXPECTED"
      if [ -e ops320/run-views.sh ]; then source ops320/run-views.sh; fi
    fi
    ;;
  *) exit 3 ;;
esac
