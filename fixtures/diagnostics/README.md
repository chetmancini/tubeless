# Paired O2/C4 fixtures

`vitest-failure-v1.json` was produced by Vitest 5.1.0 running the deliberately
failing `fixtures/diagnostics/vitest/failure.spec.ts`, then normalized by
`vitestCheckReport`. Paths are rooted at `/fixture`; recorded timings are sample
observations, not test expectations. `framework-failure-v3.json` contains a real
pipeline failure and its existing trace-codec round trip, with the same path
normalization. They have identical copies in Cloud's `tests/fixtures/diagnostics`.

These fixtures establish local format/consumer agreement. They do not establish
package publication, a Cloud dependency upgrade, native repository report
collection or production deployment. See [the contract](../../docs/structured-diagnostics.md).

## Native adapter fixtures

The other files capture controlled failing invocations. Captured checkout paths
were rewritten to `/fixture`. Tests assert observations and leave runner timing
and stack internals variable.

| Fixture                 | Producer                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `tsc-plain.txt`         | TypeScript 7.0.2, plain English diagnostics                                                 |
| `oxlint-json.json`      | Oxlint 1.96.0 JSON                                                                          |
| `eslint-json.json`      | ESLint 10.16.0 JSON                                                                         |
| `jest-json.json`        | Jest 30.5.2 CLI JSON                                                                        |
| `node-test-json.jsonl`  | Node 22.18.0 with [the example reporter](../../examples/diagnostics/node-test-reporter.mjs) |
| `pytest-json.json`      | pytest 9.2.0 with pytest-json-report                                                        |
| `go-test-json.jsonl`    | Go 1.27.4 test and build JSON                                                               |
| `cargo-test-json.jsonl` | Cargo 1.100.1 build and libtest JSON                                                        |
