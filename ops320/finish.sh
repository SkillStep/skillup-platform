set -euo pipefail
source ops320/ssh.sh
tag="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ "$tag" =~ ^[0-9]+-[0-9]+$ ]]
tmp="/dev/shm/skillup-320-$tag"
export WORK="/dev/shm/qa320-$tag"
trap 'rm -rf -- "$WORK"; rm -f "$STAGING_SSH_KEY_FILE" "$STAGING_SSH_KNOWN_HOSTS_FILE"' EXIT
if test -f "$WORK/created"; then
  remote bash -s -- "$EXPECTED" <ops320/guard.sh
  ( source ops320/auth.sh final )
  base=https://skillupshop.codistan.org
  for uri in /api/health /api/v1/health; do
    curl -fsS --max-time 15 "$base$uri" | jq -e --arg sha "$EXPECTED" '.status=="ok" and .releaseSha==$sha' >/dev/null
  done
  echo "Verified public deployment identity after the browser runs"
fi
