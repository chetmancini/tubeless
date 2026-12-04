# Choosing an execution approach

The Tubeless library runs typed, dependency-ordered work inside a Node.js
process. Use it when steps pass results to each other and you want to preview
execution, control side effects in dry runs, or inspect step-level failures and
progress. The library is not a queue, and it does not resume a step after the
process exits.

[Tubeless Cloud](https://cloud.tubeless.io) runs those same pipeline files from a
GitHub repository. A cron line in `.tubeless/crontab`, a push, the dashboard,
the CLI, the HTTP API, or MCP can start a run. Each run is an isolated
Cloudflare Worker, limited to 5 minutes of elapsed time and 10 seconds of CPU.
The free plan includes one person, 100 execution minutes, and 100 runs a month.

## Compare remote hosting options

| Option                                                   | Best fit                                                                           | Job runtime                                                                                                                                                       | Cost                                                                                                                                    | Setup and trade-offs                                                                                                                                                                                                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Tubeless Cloud](./cli.md#tubeless-cloud)                | Short TypeScript jobs triggered by a schedule, push, or API call                   | 5 minutes elapsed and 10 seconds CPU per run in an isolated Worker                                                                                                | Free plan for one person, with 100 runs and 100 execution minutes per month                                                             | Connect GitHub. Tubeless hosts the dashboard and scheduler. Pipelines must fit the Worker runtime.                                                                                                                                                    |
| [Cloudflare in your own account](./deploy-cloudflare.md) | Private Studio and Workers-compatible pipelines with R2 access                     | 14 minutes elapsed per execution. Workers Paid supports up to 5 minutes of CPU with configuration.                                                                | Workers Paid starts at $5/month. Check Durable Objects usage and R2 storage and operations separately.                                  | Deploy a Worker and configure Access. Durable Objects hold run history and queued admissions. Opt in to execution recovery for compatible steps.                                                                                                      |
| [Railway with Studio](./deploy-railway.md)               | Data pipelines with Bun or Node dependencies, native tools, or larger memory needs | Jobs can run for the life of the service process. A restart or deploy interrupts active work. Railway's public HTTP request limit is separate from job execution. | Hobby starts at $5/month with $5 of included usage. CPU, memory, persistent volume, bucket storage, and service egress determine usage. | Use `tubeless init railway` for a container with authenticated Studio, a history volume, and a private S3-compatible bucket. Launch from Studio or submit through the CLI with a durable receipt, stream logs and progress, and request cancellation. |

Cloudflare with an [enrolled Bun runner](./deploy-cloudflare.md#place-work-on-a-local-bun-runner)
can keep the same Studio and run selected pipelines on a machine you manage. The
Cloudflare deployment's execution deadline still applies. Budget for the runner's
compute in addition to Cloudflare usage.

For Railway, a continuously running service averaging 0.5 GB of RAM and 0.05 vCPU,
with 1 GB of volume storage and 1 GB in a bucket, meters roughly $6.17/month
before outbound traffic at list rates. Subscription credits apply at the workspace
level. Measure memory, CPU, and egress with your own pipeline before budgeting.
[Railway plans and rates](https://docs.railway.com/pricing/plans) ·
[Railway bucket billing](https://docs.railway.com/storage-buckets/billing) ·
[Railway HTTP limits](https://docs.railway.com/networking/public-networking/specs-and-limits) ·
[Cloudflare pricing](https://developers.cloudflare.com/workers/platform/pricing/)

## When ordinary functions are enough

A few sequential calls need no framework: use `await` for ordered work and
`Promise.all` for independent work. Tubeless helps when you need:

| Requirement                       | Tubeless support                                                   |
| --------------------------------- | ------------------------------------------------------------------ |
| Pass typed results between steps  | Dependency output types become input types                         |
| Check dependencies before running | Definitions reject missing dependencies, duplicate IDs, and cycles |
| Preview work and side effects     | `plan()` and per-step dry-run policy                               |
| Run a specific goal               | Targets include required dependencies and failure gates            |
| Reuse a workflow                  | Child pipelines, once or per item                                  |
| Inspect execution                 | Reports, progress, optional SQLite or NDJSON recording             |

See [core concepts](./concepts.md) and the [recipe index](./recipes.md).

## Nearby tools

| Tool                                                                                                       | Use it for                                     | Next to Tubeless                                                                |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| [Apache Hamilton](https://hamilton.apache.org/)                                                            | Typed Python dataflows from ordinary functions | Closest analog. Tubeless is TypeScript, with `plan()`, dry-run, CLI, and Studio |
| [listr2](https://listr2.kilic.dev/)                                                                        | Terminal task lists with live progress         | Use Tubeless when steps pass typed results and need a plan                      |
| [Prefect](https://www.prefect.io/), [Dagster](https://dagster.io/), [Airflow](https://airflow.apache.org/) | Scheduled data-platform work                   | Run a Tubeless pipeline inside one task, asset, or flow                         |
| [Temporal](https://temporal.io/), [Inngest](https://www.inngest.com/), [Trigger.dev](https://trigger.dev/) | Crash-resume and long-lived workflows          | Run a Tubeless pipeline inside one activity or durable step                     |
| [LangGraph](https://www.langchain.com/langgraph)                                                           | Dynamic LLM agent loops                        | LangGraph for the agent, Tubeless for typed steps around it                     |

## Durable platforms and Hamilton

[Trigger.dev](https://trigger.dev/) and [Inngest](https://www.inngest.com/) are
durable TypeScript platforms. A task can sleep, retry, and continue after a
crash, and the platform schedules and displays that work. Tubeless does not
replace that. Call `runOrThrow` from one of their steps when the job also needs
a typed graph. [Inngest](./inngest.md) has a host guide. Embed Trigger.dev, and
any other host, through [host embedding](../examples/host-embedding.ts).

[Apache Hamilton](https://hamilton.apache.org/) is the closest analog. Ordinary
Python functions become a dataflow. Tubeless is TypeScript: edges are explicit
`dependsOn` declarations, and the library adds `plan()`, per-step dry-run
policy, a CLI, and Studio. A Python data platform that already uses Hamilton
does not need to switch.

## Pairing with a host engine

| Need                                                       | Approach                                             | Example                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| The host owns delivery, retries, and crash resume          | Call `pipeline.runOrThrow` from a worker or activity | [`host-embedding.ts`](../examples/host-embedding.ts)    |
| One step of a local pipeline should run on another service | Use `fromRemote` for that step                       | [Remote-step composition](./remote-step-composition.md) |

The host owns persistence and acknowledgement, and a rejected run tells it
processing failed. Tubeless does not restore itself after the process exits.
Host guides: [Airflow](./airflow.md), [Temporal](./temporal.md),
[Inngest](./inngest.md), [Dagster](./dagster.md), and
[Step Functions](./step-functions.md).
