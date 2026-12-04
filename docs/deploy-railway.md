# Deploy Studio to Railway

Run your Tubeless project on Railway when your pipelines need Bun, filesystem
access, subprocesses, or native tools you can install in a Docker image. The
starter creates an authenticated Studio service, a SQLite history volume, and a
private bucket in your own Railway account.

## First deploy

Use a Bun project with a committed `bun.lock` and Tubeless in `dependencies`.
For a new project, run `bun init`, `bun add tubeless`, and `bunx tubeless init`
first. Use a dedicated project file for the commands you want operators to run.
Pass `--project <path>` if it lives somewhere other than `./tubeless.project.ts`.

Use a new Railway project for the starter. The IaC file describes the resources
in that environment. Review the plan before applying it. It should add a service,
a volume, and a bucket.

From the application root, with the [Railway CLI](https://docs.railway.com/cli)
installed and signed in:

```sh
bunx tubeless init railway
bun add -d --exact railway@3.20.3
railway init --name tubeless-studio
export PATH="$PWD/node_modules/.bin:$PATH"
railway config plan --file railway/railway.ts
railway config apply --file railway/railway.ts
openssl rand -hex 32 | tr -d '\n' |
  railway variable set TUBELESS_STUDIO_PASSWORD --stdin --skip-deploys --service tubeless-studio
railway domain --service tubeless-studio --port 8080
railway up --service tubeless-studio
```

The scaffold writes `railway/railway.ts`, `railway/Dockerfile`, and the Dockerfile's
ignore file. It leaves your application's deployment files alone. Railway's
CLI upload respects your project's `.gitignore`. Review its exclusions for local
credentials, private data, and caches before running `railway up`. The Dockerfile
has its own exclusions for common secrets and installs production dependencies
from the Bun lockfile. Customize it if jobs need additional tools or build steps.

Open the generated HTTPS domain. Sign in as `admin` with
`TUBELESS_STUDIO_PASSWORD` from the Railway service's **Variables** tab. Use
**Run pipeline** in Studio to start a command. For updates, run
`railway up --service tubeless-studio` again. If you switch to a custom domain, set
`TUBELESS_STUDIO_PUBLIC_URL` to its HTTPS origin and redeploy.

To inspect the deployed commands and their input fields from the CLI, supply
`TUBELESS_STUDIO_PASSWORD` in the calling environment and list the catalog.

```sh
tubeless remote pipelines list --host https://jobs.up.railway.app --provider railway --json
```

See [remote pipeline discovery](./cli.md#list-deployed-pipelines) for saved
connections and JSON output. Railway supplies the deployment ID through its
[deployment variables](https://docs.railway.com/variables/reference).

## Submit and wait from CI

Set `TUBELESS_STUDIO_PASSWORD` from your CI secret store. Save a connection or
pass `--host <https-origin> --provider railway` to each command. The input file
contains the command parameter keys shown by `remote pipelines list --json`.
Use `--input-file -` to read the same JSON from stdin.

```sh
tubeless remote connect https://jobs.up.railway.app --provider railway --name jobs
tubeless remote run ingest --remote jobs --input-file input.json \
  --idempotency-key ingest.release-42 --json
```

An attached `remote run` streams retained and live pipeline logs and progress.
Add `--detach` to get the `executionId` as soon as Railway accepts the job, then
use `remote status <execution-id> --follow` to stream from another process.
The CLI resumes from the last event it read when a stream reconnects.
Without `--follow`, `status` returns the current snapshot. With `--json`,
an attached run or followed status writes a single terminal status to stdout.

```sh
tubeless remote status <execution-id> --remote jobs --follow
tubeless remote cancel <execution-id> --remote jobs
```

Cancellation is cooperative within the running Studio process. The cancel command
returns the current status with the request recorded, and following reports the
final outcome. Ctrl-C stops the local CLI wait and the remote run may continue.
An attached run or followed status exits with `0` on completion, `6` on failure
or an unknown outcome, and `7` on cancellation or local interruption.

Use a stable idempotency key for each intended launch. If the submission reply
is lost, retry with the same key, command, and JSON values to receive the
original execution ID. Reusing the key with different input returns a conflict.
Receipts and statuses survive restarts on the mounted volume. After a restart or
redeploy, unfinished executions report `outcome_unknown` with reason
`host_terminated`. Inspect history and side effects before deliberately launching
again with a new key. If following stops during a deploy, resume it with the
execution ID once Studio is reachable.

## Use the bucket

The generated Railway service variables reference the private bucket's
`BUCKET`, `ENDPOINT`, `REGION`, `ACCESS_KEY_ID`, and `SECRET_ACCESS_KEY`.
Read them in your server-side pipeline code. For example, this function creates a
Bun S3 client from the virtual-hosted endpoint of a newly created Railway bucket:

```ts
import { S3Client } from "bun";

export function studioBucket() {
  const {
    TUBELESS_BUCKET,
    TUBELESS_S3_ENDPOINT,
    TUBELESS_S3_REGION,
    TUBELESS_S3_ACCESS_KEY_ID,
    TUBELESS_S3_SECRET_ACCESS_KEY,
  } = process.env;
  if (
    !TUBELESS_BUCKET ||
    !TUBELESS_S3_ENDPOINT ||
    !TUBELESS_S3_REGION ||
    !TUBELESS_S3_ACCESS_KEY_ID ||
    !TUBELESS_S3_SECRET_ACCESS_KEY
  ) {
    throw new Error("Configure the Studio bucket variables.");
  }
  const endpoint = new URL(TUBELESS_S3_ENDPOINT);
  endpoint.hostname = `${TUBELESS_BUCKET}.${endpoint.hostname}`;
  return new S3Client({
    endpoint: endpoint.origin,
    region: TUBELESS_S3_REGION,
    accessKeyId: TUBELESS_S3_ACCESS_KEY_ID,
    secretAccessKey: TUBELESS_S3_SECRET_ACCESS_KEY,
    virtualHostedStyle: true,
  });
}
```

Use `studioBucket().file(key)` in a handler. Put writes in a step with
`dryRun: "skip"` and use [artifact lineage](./artifacts.md) to show the object's
`s3://` URI in Studio. Keep object contents in the bucket and credentials out of
launch parameters, logs, and trace data. Add application credentials through
Railway service variables. If you manage them with the scaffold's IaC file,
use `preserve()` for values stored in Railway.

See [Railway bucket connections](https://docs.railway.com/storage-buckets) and
[Bun's S3 client](https://bun.sh/docs/runtime/s3).

## Execution and operations

- Studio serves one trusted team. The shared admin credential permits every
  command in the deployed catalog and access to all recorded history. Rotate
  it in Railway and redeploy.
- The service runs pipelines in its Bun process. A browser can disconnect after
  launch while work continues. A restart or redeploy interrupts active work.
  CLI admission and status are persisted in `/data/runs.sqlite`. The service
  records an intent digest and execution metadata for each CLI submission.
- The volume keeps `/data/runs.sqlite` between deploys. Keep one replica and set
  up [volume backups](https://docs.railway.com/volumes/backups) for history you
  need to retain. A volume-backed deploy can briefly interrupt Studio.
- The generated start command uses `tubeless ui --railway`. It listens on
  Railway's `PORT`, uses the mounted volume at `RAILWAY_VOLUME_MOUNT_PATH`, and
  requires a known public origin and admin credential before loading the
  project. `GET /healthz` supplies empty readiness responses for Railway's
  deployment probe. Studio and its API require authentication.
- See the [remote comparison chart](./comparison.md#compare-remote-hosting-options)
  for costs, runtime limits, and other hosting options.
