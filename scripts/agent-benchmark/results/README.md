# Coding agent measurements

This pilot covers four small, dependency-free JavaScript projects. Each request requires reading a project specification, modifying the implementation or data, and verifying the final changes. The grader independently checks the delivered files.

## Same model, three harnesses

On `gpt-5.4-mini`, Codex completed one more task than Tubeless or Pi across 12 attempts each. **All 36 attempts passed the visible tests and verified the final edits. Only 22 passed the hidden tests.** Every harness solved the delivery queue three times. The data migration accounted for seven of the fourteen failures.

| Harness         | Passed | Ledger | Queue | Planner | Migration | Median time | Median input | Median output | Median tool calls |
| --------------- | -----: | -----: | ----: | ------: | --------: | ----------: | -----------: | ------------: | ----------------: |
| Tubeless 0.4.13 |   7/12 |    1/3 |   3/3 |     2/3 |       1/3 |      16.3 s |       20,899 |         1,816 |                 9 |
| Pi 1.4.0        |   7/12 |    2/3 |   3/3 |     2/3 |       0/3 |      14.9 s |       13,304 |         1,879 |              10.5 |
| Codex 0.177.4   |   8/12 |    2/3 |   3/3 |     2/3 |       1/3 |      20.2 s |       51,834 |         1,942 |                 5 |

Matching by task and round, Tubeless and Pi both passed five times, both failed three times and each passed twice when the other failed. Tubeless and Codex both passed five times, both failed twice, Tubeless alone passed twice and Codex alone passed three times. The one-attempt gap is too small to establish a ranking. In the final two rounds all three scored 5/8.

The medians include incorrect completions. Inputs include cached tokens. Across all 12 attempts per harness, Tubeless made 98 inference requests, Pi 63 and Codex 77. Calls in the table count proposed tools, so fewer calls can reflect more work bundled into a shell command.

Replaying retained edits exposed specific gaps in verification. A Tubeless ledger solution and a Pi ledger solution both read inherited object properties as balances for account names such as `constructor`. A Tubeless migration rejected a valid route ID for a similar reason. One Codex planner solution passed the library tests while the CLI could not parse. These are individual observations. The suite exercises JavaScript object keys in several tasks, so one kind of mistake can affect multiple scores.

## Claude Code with a local login

Claude Code 2.1.346 with `claude-sonnet-4-6` passed **4 of 8 attempts**. It passed both queue and planner runs. Both migration attempts and one ledger attempt failed hidden checks. The other ledger attempt timed out after 180 seconds. The seven completed attempts had a median duration of 32.3 seconds and median usage of 65,747 input and 2,374 output tokens.

This is a separate configuration. The Anthropic API rejected the available key, so there was no same-model comparison with Tubeless and Pi. Claude Code used a local login in restricted mode, file tools and a Docker-backed MCP check. Its CLI reported usage directly. The timeout has no token measurement. The container adapters for Anthropic were tested offline with scripted responses only.

## Reproduce the analysis

From the repository root, run the two comparisons separately.

```sh
cd scripts/agent-benchmark
node analyze.ts results/openai-1.json results/openai-2.json
node analyze.ts results/claude-1.json results/claude-2.json
```

The JSON files contain individual observations. [OpenAI pilot](openai-1.json) and [repeats](openai-2.json) cover three rounds. [Claude login pilot](claude-1.json) and [repeat](claude-2.json) cover two. Each file contains one or more complete rounds. Authentication probes, adapter development, single-task diagnostics and synthetic smoke checks are excluded.

All campaigns used the same task hashes, local Tubeless runtime from `dbc01289`, image, low effort setting and three-minute deadline. The first campaigns were recorded during driver development. Their summaries were regenerated and the configured effort and login mode recorded afterward. Later runs also saved edits locally, tightened relay validation, checked that grader imports finished and provided public assertion details on failed Claude MCP checks. These changes can affect recovery. The pilot files have no driver hash. The runtime fingerprint was added after data collection.

The observations are descriptive. Repeating four projects measures variation on those projects. It does not establish performance across repositories. The runs shared a machine, and some OpenAI and Claude sessions overlapped. Provider latency, prompt caching and local contention affect timing. See the [method and scoring rules](../README.md).
