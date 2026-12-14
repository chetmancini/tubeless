# End-to-end coding agent benchmark

Run the same change request in fresh projects with Tubeless, Pi, Codex and Claude Code. Each harness uses its own prompts, tool implementations, planning, retries and completion logic. The tests grade the files left behind. No LLM judge is involved.

[Measured runs and interpretation](results/README.md) · [Tasks](../fixtures/agent-benchmark) · [Driver](benchmark.ts)

## Run locally

From the repository root, use Node 24, Bun and a local Docker daemon with permission to bind mount your workspace and temporary directory. The image pins the three CLI versions. Its build receives just the Dockerfile. The tools, fixtures and measurements stay in the checkout.

```sh
bun install --frozen-lockfile
bun run eval:compare
docker build -t tubeless-agent-benchmark:local - < scripts/agent-benchmark/Dockerfile
node scripts/agent-benchmark/smoke.ts
```

The default command builds Tubeless and prints the plan without contacting a model. The smoke test feeds synthetic provider responses to all six container adapters and checks that every unmodified project fails both test suites. It requires the image and a build. Ordinary Vitest coverage runs without Docker or credentials.

### Paid runs

Only `--live` starts trials. Set the provider's API key in the environment. Review the dry run first. The commands below use the current build, so run `bun run build` after changing Tubeless. Avoid rebuilding while a campaign is running.

```sh
bench=scripts/agent-benchmark/benchmark.ts

# OPENAI_API_KEY, default gpt-5.4-mini
node "$bench" --live --repeats 3 --out logs/agent-benchmark/openai

# ANTHROPIC_API_KEY, default claude-sonnet-4-6
node "$bench" --live --provider anthropic --repeats 3 --out logs/agent-benchmark/anthropic

# A narrower test
node "$bench" --live --tasks planner,queue --harnesses tubeless,pi --timeout-ms 120000

# Separate mode for an existing host Claude Code login
node "$bench" --live --claude-login --out logs/agent-benchmark/claude
```

| Provider     | Harnesses            | Execution                                    |
| ------------ | -------------------- | -------------------------------------------- |
| OpenAI       | tubeless, pi, codex  | Responses API through Docker                 |
| Anthropic    | tubeless, pi, claude | Messages API through Docker                  |
| Claude login | claude               | Restricted host CLI with a Docker check tool |

Use `--model` for an exact model ID supported by every selected client. Each requests low effort. Harness defaults for thinking, prompt caching, parallelism and context management can still differ. Each provider run is its own comparison. Pi and Tubeless can run on both providers. Treat differences across providers as differences between whole configurations.

The default is one round, each harness once per task. The starting harness rotates across tasks and rounds. Three rounds balance start positions for three harnesses. Trials run serially in one process. Each has 180 seconds by default and up to 40 inference requests through the relay, or 40 turns for Claude login. These limits do not cap dollars. Provider errors stop the campaign. An incomplete run retains prior measurements. Output directories must be new.

## What counts as success

| Fixture   | Required outcome                                            | Examples of held-out checks                                            |
| --------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| ledger    | Repair import, corrections and reconciliation               | Negative ties, account moves, malformed inputs, CLI totals             |
| queue     | Deliver concurrently with retries and duplicate suppression | Slot reuse under a blocked job, failure isolation, result order        |
| planner   | Implement dependency targeting in the library and CLI       | Reachable cycles, repeated flags, exact stdout, stderr and exit status |
| migration | Migrate data and preserve the old reader contract           | Key collisions, ordering, version errors and nested copy independence  |

1. The harness must terminate successfully with a completed turn.
2. The workspace must contain exactly the original files. Only the specified targets may change. The grader rejects links, special files and files over 256 KiB.
3. The agent must see a successful `node check.mjs` result for its final edits. The visible check prints a SHA-256 digest of the editable files. The runner looks for that digest in subsequent requests or Claude tool results. This measures observed verification and can miss output the harness suppresses or truncates. It is not tamper-proof.
4. The runner copies the final files to a fresh workspace and adds the withheld suite. Public and hidden tests run separately in disposable containers with read-only mounts and no network. Generated code never runs directly on the host.

`correct` counts completed, in-scope projects passing both suites. `passed` additionally requires verification. Use the full attempt count as denominator and inspect errors. Exit 0 means all passed, 1 indicates a scoring failure, and 2 indicates a recorded execution error or partial run.

## Inspect the evidence

Each run writes an atomic `report.json` after each trial. It includes configuration, versions, Git revision, image identity, fixture hashes, durations, requests, usage, check outcomes and failure classes. In-scope edits are saved as local `*-changes.json` files. They contain untrusted code. Keep these files under ignored `logs/`. The report excludes credentials, transcripts, tool arguments, provider bodies and generated code.

```sh
node scripts/agent-benchmark/analyze.ts logs/agent-benchmark/openai/report.json
node scripts/agent-benchmark/replay.ts planner logs/agent-benchmark/openai/1-planner-pi-changes.json
```

Analysis accepts multiple complete campaigns with matching tasks, fixture hashes, revision, image, harness set, model, effort, login mode and timeout. Check driver versions when combining runs. The paired table counts the tasks and rounds where just one harness passed, both passed, neither passed or an execution error occurred. Replay uses the current fixture and image to rerun public and withheld checks. Compare its printed fixture hash to the original before interpreting a difference. It cannot recover the original agent's verification behavior.

Time is wall time from launching Docker or the host CLI through exit, including startup, inference, tools and shutdown. Setup and independent grading are excluded. Medians cover completed attempts including incorrect answers. Input includes cached tokens. Provider-reported output includes reasoning where counted. Calls are proposed work tools, excluding Tubeless's internal finish call. One shell command can do more work than several file operations. Unavailable counters remain null. These metrics do not measure billed cost.

## Isolation and extension

The runner uses a fresh non-root Linux container with CPU, PID and memory limits and no external network. It mounts just the temporary project writable and the Tubeless build, manifest and guest script read-only. The host relay supplies credentials only to fixed inference endpoints. The container sees placeholder keys. CLI user settings and sessions start fresh. Codex uses the outer container as its sandbox. Use only trusted benchmark definitions and images.

The optional login mode runs a local Claude Code version supporting `--restricted` with file tools and a single MCP check operation. The operation can only run the fixed public test in Docker. The CLI handles authentication. Its prompt includes how to invoke that tool. This setup has different permissions, startup costs and usage accounting, so report it separately.

To add a task, put a flat UTF-8 project in `scripts/fixtures/agent-benchmark/<id>/`, with a failing `public.mjs`, a separate `hidden.mjs` and a clear contract. Register the goal and editable paths in [tasks.ts](tasks.ts). Keep fixture bytes stable because they determine both the prompt context and the hash. Run the offline smoke check and test a known solution with replay. For a new harness, pin its version in the Dockerfile, register its supported providers in [provider.ts](provider.ts), and add its command, relay configuration and terminal success event to [guest.ts](guest.ts).
