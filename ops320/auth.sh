set -euo pipefail
export STAGING_QA_MAILBOX_TOKEN="$(openssl rand -hex 32)" STAGING_QA_MAILBOX_URL=http://127.0.0.1:4343
echo "::add-mask::$STAGING_QA_MAILBOX_TOKEN"
export STAGING_WEB_URL=https://skillupshop.codistan.org
export STAGING_QA_LEARNER_EMAIL='skillup+qa-learner@codistan.org'
export STAGING_QA_PUBLISHER_EMAIL='skillup+qa-publisher@codistan.org'
node tools/staging-qa-ssh-otp-bridge.mjs >"$RUNNER_TEMP/bridge.log" 2>&1 &
bridge=$!
trap 'kill "$bridge" 2>/dev/null || true; rm -f "$RUNNER_TEMP"/*.state "$STAGING_SSH_KEY_FILE" "$STAGING_SSH_KNOWN_HOSTS_FILE"' EXIT
for i in $(seq 1 25); do
  if curl --fail --silent --max-time 2 "$STAGING_QA_MAILBOX_URL/health" >/dev/null; then break; fi
  sleep 1
done
node --input-type=module <<'JS'
import {createAuthenticatedState} from "./qa/staging-certification/helpers/identity.mjs";
const name=process.env.ROLE;
if(!["LEARNER","PUBLISHER"].includes(name))throw Error("Invalid staging operator");
try{
 await createAuthenticatedState(process.env["STAGING_QA_"+name+"_EMAIL"],process.env.RUNNER_TEMP+"/"+name+".state");
 console.log("Verified staging QA "+name+" by normal sign-in");
}catch(e){
 console.error("Staging QA login failed. "+(e.message.match(/HTTP \d+|No staging OTP|challenge identifier|ECONNREFUSED|Timeout/)?.[0]||"authentication unavailable"));process.exit(1);
}
JS
