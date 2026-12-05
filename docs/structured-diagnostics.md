# Structured check failures

Turn a compiler, linter, or test invocation into a bounded, machine-readable
report. The adapters and reader are available from `tubeless/check-report` in
Node, Bun, and Workers.

## Capture a native report

Keep your existing process supervisor. Capture the format for your tool and pass
the text to its adapter after the invocation settles. For stdout formats, capture
stderr separately. Pass `undefined` when the report could not be obtained.

| Tool       | Adapter                | Native output                                                                                                                                                                                                                    |
| ---------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vitest 5   | `vitestCheckReport`    | [JSON reporter](https://vitest.dev/guide/reporters), `vitest run --reporter=json --outputFile=vitest.json --includeTaskLocation`                                                                                                 |
| TypeScript | `tscCheckReport`       | [Non-pretty compiler diagnostics](https://www.typescriptlang.org/tsconfig/pretty.html), `tsc --noEmit --pretty false --locale en > tsc.txt`                                                                                      |
| Oxlint     | `oxlintCheckReport`    | [JSON formatter](https://oxc.rs/docs/guide/usage/linter/output-formats.html), `oxlint --format=json > oxlint.json`                                                                                                               |
| ESLint     | `eslintCheckReport`    | [JSON formatter](https://eslint.org/docs/latest/use/formatters/#json), `eslint . --format json --output-file eslint.json`                                                                                                        |
| Jest       | `jestCheckReport`      | [CLI results](https://jestjs.io/docs/cli#--json), `jest --json --outputFile=jest.json --testLocationInResults`                                                                                                                   |
| Node.js    | `nodeTestCheckReport`  | Copy the [TestsStream reporter](../examples/diagnostics/node-test-reporter.mjs) and run `node --test --test-reporter=./node-test-reporter.mjs > node-test.jsonl`                                                                 |
| pytest     | `pytestCheckReport`    | With [pytest-json-report](https://github.com/numirias/pytest-json-report) installed, run `pytest --json-report --json-report-file=pytest.json --json-report-omit keywords streams log traceback warnings`                        |
| Go         | `goTestCheckReport`    | [Test and build events](https://pkg.go.dev/cmd/test2json), `go test -json ./... > go-test.jsonl`                                                                                                                                 |
| Cargo      | `cargoTestCheckReport` | [Cargo and nightly libtest JSON](https://doc.rust-lang.org/cargo/reference/external-tools.html#json-messages), `cargo +nightly test --message-format=json -- --format=json -Z unstable-options --report-time > cargo-test.jsonl` |

Keep the TypeScript invocation in single-run mode and exclude other stdout
formats such as `--listFiles` or `--diagnostics`. Use standard libtest harnesses
for Cargo. Keep libtest capture enabled so test output stays inside JSON events.
For pytest, use the full report so test details are available.
The Node reporter captures test-file stderr in the raw JSONL. The adapter
includes bounded stderr from the failing file when its test process fails.

Pass each adapter its captured text and `CheckReportOptions`:

- `root`: the absolute source root as seen by the tool. Launch from that
  directory for tools that emit working-directory-relative paths.
- `toolVersion`: the observed runner or compiler version.
- `context`: pipeline, run, step, and optional attempt and source identity. Set
  `context.rawOutputArtifact` if you retain the native output.
- `process`: the separately observed process outcome, including whether the
  native output was fully captured.

The adapter returns `{ state: "available", report }`, `missing`, `malformed`,
`unsupported-version`, or `oversized`. Existing imports of
`vitestCheckReport` from `tubeless/node` also work.

Save the report as a JSON artifact and record it with `context.recordArtifact`,
keeping the body out of trace metadata ([artifact lineage](artifacts.md)). On Cloud,
upload it through the run-scoped artifact capability with a filename ending in
`.check-report.json` and type `application/json`. Persist the report **before**
turning the native nonzero exit into a step failure, and let the process outcome
still fail the check even if the report claims every test passed.

## Report contract (version 1)

`CheckReport`, `CheckProcessOutcome`, `CheckTest`, `CheckFailure`, limits, and
`readCheckReport` are exported from `tubeless/check-report`. A report describes one
invocation, not repository coverage, and contains:

- `version: 1`, tool name and version, and your invocation and source context
- the native process outcome, independent of test claims: exited, signalled,
  timed-out, cancelled, spawn-failed, or unavailable
- per-test file or runner scope, suite ancestry, title, outcome, and available
  duration, location, and failure details
- report-level `failures` for compiler and lint diagnostics, collection errors
  and suite setup errors. Linter messages include severity and rule when supplied.
- `completeness`, `truncated`, and `omittedTests`

Test IDs encode `[file, suiteAncestry, title, duplicateOrdinal]` as JSON. When
the tool supplies source files for test identity, paths are relative to `root`
with `/` separators. The adapters reject outside-root test paths and overlong
identities. Duplicate names carry `ambiguous: true`.

Go uses `<go:PACKAGE>` and Cargo uses `<cargo:libtest-N>` in the required
`file` field. The Cargo number is the one-based harness order within that
invocation. Use those values as report identities. Go output and Cargo panic
text can contain source hints inside a diagnostic message. Optional locations
outside the source root are omitted.

Vitest and Jest report final retry outcomes. Go repetitions appear as separate
observations. Missing durations and locations remain absent. When a stream lacks
its terminal result or its announced test count disagrees with the observed
results, the report is incomplete.

Limits are 2,000,000 input bytes, 32 KiB per normalized report, 128 tests with
priority for failures, four failures per test, and 16 report-level failures.
Messages are limited to 2,000 characters and stacks to 4,000 characters. Clipping
sets `truncated: true` and `completeness: "incomplete"`. The decoder rejects
invalid JSON, oversized reports, and unknown contract versions. It drops unknown
fields.

`checkReportCompleteness` conservatively marks pending tests, unavailable process
outcomes, and incomplete output as incomplete, even if uploaded JSON claims
otherwise. Never treat absent diagnostics as a passing check.

## Cloud and CLI

Cloud keeps your `PipelineError` fields in bounded `structuredError` step snapshots
and `structuredErrors` run snapshots alongside the legacy `error` string: classification,
codes, stack, causes (four levels), validation issues, and fan-out details, each with
`truncated: true` on loss. Run-level errors keep eight entries plus
`omittedStructuredErrors`; each snapshot is capped at 12 KB
(`projectStructuredErrors`, `STRUCTURED_ERROR_LIMITS`). `cloud inspect --json`
preserves these fields on a retained snapshot. Foreground `cloud run --json`
and `cloud follow --json` return them after the run settles.

CLI inspection, the retained-run API response and hosted MCP `get_run` include `diagnostics` with up
to two report artifacts with their decoder state, plus `omitted`. `missing` means no
report was uploaded for a captured run; `unavailable` means the record predates
capture. Identities inside a report are untrusted claims; the enclosing run and
artifact name establish ownership. `nativeCommands` lists observed command exits
separately and never promotes exits from a report.

Read grants expose these bounded contents; downloading full artifacts still needs
`artifacts:read`. Workspace, pipeline, and retention checks apply to API and MCP,
and a report body cannot mint check receipts or deployment evidence.
