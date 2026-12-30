set -euo pipefail
source ops320/ssh.sh
tag="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ "$tag" =~ ^[0-9]+-[0-9]+$ ]]
tmp="/dev/shm/graded-320-$tag"
export WORK="/dev/shm/qa320-$tag"
mkdir -m700 "$WORK"
cleanup(){ rm -rf -- "$WORK";rm -f "$STAGING_SSH_KEY_FILE" "$STAGING_SSH_KNOWN_HOSTS_FILE"; }
trap cleanup EXIT
SHARD=0
operation=check
remote bash -s -- "$EXPECTED" <ops320/guard.sh
for uri in /api/health /api/v1/health;do
  curl -fsS --max-time 15 "https://skillupshop.codistan.org$uri" | jq -e --arg sha "$EXPECTED" '.status=="ok" and .releaseSha==$sha' >/dev/null
done
source ops320/auth.sh
remote bash -s -- "$EXPECTED" <ops320/guard.sh
