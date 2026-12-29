set -euo pipefail
umask 077
test "$GITHUB_ACTOR" = waseem99
test -n "$STAGING_HOST" && test -n "$STAGING_SSH_USER" && test -n "$STAGING_SSH_KEY" && test -n "$STAGING_SSH_HOST_FINGERPRINT"
test "$STAGING_HOST" != skillupshop.com
test "$STAGING_HOST" != www.skillupshop.com
export STAGING_SSH_KEY_FILE="$RUNNER_TEMP/stage-key" STAGING_SSH_KNOWN_HOSTS_FILE="$RUNNER_TEMP/stage-known"
printf '%s\n' "$STAGING_SSH_KEY" >"$STAGING_SSH_KEY_FILE"
unset STAGING_SSH_KEY
chmod 600 "$STAGING_SSH_KEY_FILE"
ssh-keyscan -T 15 -H "$STAGING_HOST" >"$RUNNER_TEMP/candidate-hosts" 2>/dev/null
: >"$STAGING_SSH_KNOWN_HOSTS_FILE"
while IFS= read -r entry; do
  fp=$(ssh-keygen -l -f - <<<"$entry" | awk '{print $2}')
  if [[ "$fp" == "$STAGING_SSH_HOST_FINGERPRINT" ]]; then echo "$entry" >>"$STAGING_SSH_KNOWN_HOSTS_FILE"; fi
done <"$RUNNER_TEMP/candidate-hosts"
test -s "$STAGING_SSH_KNOWN_HOSTS_FILE" || { echo 'Unverified staging host'; exit 1; }
remote() {
  ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$STAGING_SSH_KNOWN_HOSTS_FILE" -o GlobalKnownHostsFile=/dev/null -i "$STAGING_SSH_KEY_FILE" -o ConnectTimeout=15 "$STAGING_SSH_USER@$STAGING_HOST" "$@"
}
export STAGING_SSH_BRIDGE_HOST="$STAGING_HOST" STAGING_SSH_BRIDGE_USER="$STAGING_SSH_USER"
