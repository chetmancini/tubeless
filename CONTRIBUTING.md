# Contributing

Pull requests are accepted for now. Tubeless is a small-maintainer project: a
merged PR does not come with commit access, and there is no SLA. Open an issue
before a large or public-API change. Report vulnerabilities privately via
[`SECURITY.md`](./SECURITY.md).

## Prerequisites

- Bun 1.3.14 or later
- Node.js 22.18 or later
- GNU Make

## Working on the package

```sh
make install
make check
```

`make check` is the gate CI runs: it bootstraps the package, then runs the
remaining checks as a concurrent Tubeless pipeline defined in
[`scripts/check-pipeline.ts`](./scripts/check-pipeline.ts) and records
`logs/check.ndjson`. `make help` lists the rest.

Builds and type checks use the pinned `tsrs` compiler in its default mode; keep
fast mode disabled. Packed-consumer checks compile a fixture for every public entry
point with the pinned and oldest supported TypeScript (`typescript-floor`) under
`NodeNext` and `Bundler` resolution.

For end-to-end agent comparisons, see the [coding agent benchmark](scripts/agent-benchmark/README.md).
Its live runs are opt-in and use provider credits.

### Fast loops

Tests and type checks resolve `tubeless` from `dist/`, so they need a build after
source changes; `make test` and `make typecheck` run one for you. With `dist/`
current, `make test-run` and `make typecheck-run` skip the build. `make lint` never
rebuilds. `make watch` rebuilds `src/` on change, regenerates the Studio client,
and re-runs tests; `make studio-check` fails when the served bundle does not match
its sources.

### Bounded verification

`bun run tla` builds the package and runs [TLA-ts](https://tla-ts.com/llms.txt).
Use `bun run tla:run` with a current build. The same check runs in `make check`
and the Node 24 PR job. A failure prints the model, invariant and counterexample
in the job log and the Tubeless trace.

The [models](scripts/tla/) call the built package directly. They check graph
ordering, dependency skips, agent limits, batch results, retries, cancellation
and rate limiting. For example, the rate limiter model tries three calls with
four intervals, sequential or queued callers and an on-time or late timer.
A pass covers the stated properties and finite inputs. It does not cover every
asynchronous interleaving or replace the runtime tests.

To extend coverage, add a `scripts/tla/*.tla.ts` file. Keep each input in model
state so the trace identifies the failing case. Register the expected input
count and invariant names in [coverage.ts](scripts/tla/coverage.ts). The gate
rejects skipped exports, missing invariants and incomplete searches. When
upgrading `tla`, check its frame and search output against that guard.

### Code quality

Run `make lint` while editing. Oxlint treats correctness findings and unused
disable directives as errors. If a rule misreads an intentional edge case, name
the rule on the affected line and explain why. Keep executable examples on
public package imports and follow the [source boundaries](./src/README.md).

Vitest and Landmines rules reject focused, skipped, duplicate and assertion-free
tests. If a helper owns the assertions, use a specific name and register it in
`vitest/expect-expect` after checking that it always asserts. Tests should wait
for observable events or use fake timers for timing assertions. Keep assertions
unconditional and put expected values in the `test.each` case table. Reduce
per-file allowances as conditional assertions, parameter branches, and timeout
overrides are removed. Keep unit tests beside the modules they exercise. Reserve
dedicated test directories for integration, end-to-end, and other
cross-functional suites. The Vitest diagnostics fixture deliberately exercises
spec-file discovery, retries, skipped tests and duplicate titles.

Split source files by responsibility before they exceed 500 lines. Existing
longer files are capped at their recorded size. Group related modules into
subdirectories once three siblings would share a filename prefix or a directory
would exceed 20 source files. Lower existing directory and prefix allowances as
their counts shrink, and remove the entries once the defaults apply.

## Dependency pins

Prerelease tooling is pinned exactly, and the pins must agree:

- `package.json` `devDependencies` holds `tsrs`, `cf`, `@cloudflare/vite-plugin`,
  and `miniflare`.
- `CLOUDFLARE_DEV_DEPENDENCIES` in
  [`src/workbench/workbench-init-cloudflare.ts`](./src/workbench/workbench-init-cloudflare.ts)
  is what `tubeless init cloudflare` stamps into user projects; the same exact
  versions appear in the install command in
  [`docs/deploy-cloudflare.md`](./docs/deploy-cloudflare.md).
- `website/package.json` holds the `tsrs` compiler and `@types/node` the docs
  site type-checks with.

Tests keep those copies equal: the Cloudflare scaffold pins to the package
devDependencies, and `scripts/workspace-pins.test.ts` keeps the website compiler
and Node types on the same line as the package.

### Graduating prerelease pins

`tsrs`, `cf`, and `@cloudflare/vite-plugin` are prereleases upstream. When a
stable release supersedes a pin:

1. Bump the exact versions in `package.json`, and update
   `CLOUDFLARE_DEV_DEPENDENCIES` and the `docs/deploy-cloudflare.md` install
   command in the same change. Keep `miniflare` on the exact version `cf` pins.
2. Run `bun install` at the package root and in `website/`, and commit both
   lockfiles.
3. Move `website/package.json` `tsrs` (and `@types/node`) to the same pins.
4. Run `make check` and `make website-build` before cutting a release.

## Public API and docs

Before changing usage or public behavior, read [`docs/agent-guide.md`](./docs/agent-guide.md)
and the repository-local [`tubeless` skill](./skills/tubeless/SKILL.md). Module
ownership and dependency rules are in [`src/README.md`](./src/README.md).

Do not edit `docs/api-reference.md` or `docs/api-report.json` by hand; after an
intentional public-surface change run `bun run api:generate`. Keep examples on
public package imports. A changed surface hash with unchanged names means a public
declaration changed. A pull request that removes a public export is labelled
`breaking` automatically; apply the label by hand for an incompatible change to an
existing export. Either way, add a one-line migration note to the pull request
description.

## Website

The public site lives in [`website/`](./website/) and is not part of the npm
package. Run it with `cd website && bun ci && bun run dev`; see
[`website/README.md`](./website/README.md). `make check` does not build it; use
`make website-build`.

## License

Contributions are accepted under the MIT License in [`LICENSE`](./LICENSE).
