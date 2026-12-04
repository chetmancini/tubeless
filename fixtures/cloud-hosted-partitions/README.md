# Cloud hosted partition fixtures

`v1/node-check.json` carries the admission envelopes and launcher evidence from
`tests/fixtures/node-check/partitions-v1.json` at
`chetmancini/tubeless-cloud@025b2d1397e1d7d3312e5021e951bd36dca90b7d`.
Cloud's `tests/node-check.integration.mjs` exercises the corresponding native
admission and settlement. The OSS fixture projects those records into retained
CLI responses, including full and selected outcomes.

`bun run pack:verify` drives the installed CLI against those responses and
checks the exact HTTP requests. Cloud's integration tests own admission policy
and evidence verification.
