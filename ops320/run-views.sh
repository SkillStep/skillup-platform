if [ "$SHARD" = 0 ]; then
  node qa/staging-certification/phase-one-views.mjs verify first "$operation"
fi
for uri in /api/health /api/v1/health; do
  curl -fsS --max-time 15 "$base$uri" | jq -e --arg sha "$EXPECTED" '.status=="ok" and .releaseSha==$sha' >/dev/null
done
echo "Public Codistan web and API pinned throughout QA"

# The following grouped checks share the same two short-lived learner accounts.
trap - EXIT
