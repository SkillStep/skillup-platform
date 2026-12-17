# Chunk 29 — comparative reliability evidence

Status: synthetic HTTP/DB integration passed; final full CI not yet certified.

| Metric | Chunk 27 | Chunk 28 |
|---|---:|---:|
| Synthetic learner identities (four-way batches) | 50 | 50 |
| HTTP requests | 307 | 231 |
| HTTP 200 | 201 | 201 |
| HTTP 400 / 401 / 403 / 404 | 6 / 5 / 2 / 9 | 6 / 5 / 2 / 9 |
| HTTP 409 total | 84 | 8 |
| Independent-operation 409s requiring caller retry | 76 | 0 |
| Intentional conflict responses | 8 | 8 |
| Max caller retries | 3 | 0 |
| Individual request p50 / p95 / max ms | 4 / 20 / 72 | 3 / 41 / 206 |
| Durable first-slot attempts / points | 50 / 500 | 50 / 500 |

Baseline quality run 49471024694, artifact 16847695947. Optimized run 49472715989, artifact 16848415481, digest sha256:29a311a3ad4b115bd93e31ccc8590ced68f8b156214583ed9b17992028827a2f. Both exercised actual Fastify routes and disposable migrated PostgreSQL. All 29 named synthetic HTTP cases, eight-way competing submission/settlement, grant/session denial and legacy integrity passed. Independent-operation retry counts are client-visible; internal database retry counts are not measured. Higher tail latency is consistent with bounded server retry, not a controlled causal benchmark. Single runs, small workload, different response mix, no production capacity/SLA claim. Preserve serializable isolation and intentional conflict behavior.

Chunk 28 repeatable seed 49472715983 passed. Full Quality stopped only at a single formatter difference in the transaction helper; corrected exactly in Chunk 29. No additional runtime behavior changes. Workspace tests (including numeric boundaries and retry exhaustion), container builds and three-viewport browser tests remain subject to fresh exact-head CI. Existing private contract blobs and content are not modified by this formatting-only correction. Final technical certification requires full green quality and seed on the new head. Manual mapping, authenticated independent approvals, actual clone rehearsal and authorized staging QA remain blocked. No merge, deployment, grants or activation.
