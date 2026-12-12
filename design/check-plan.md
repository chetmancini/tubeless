# Preview JavaScript checks with `tubeless check plan`

Proposal for the discovery portion of [#407](https://github.com/chetmancini/tubeless/issues/407).

When opening an unfamiliar checkout, a developer should be able to see which
checks the project supports before installing dependencies or running project
code. Today that takes a [small TypeScript wrapper](../docs/node-check-recipe.md#detect-checks-from-a-checkout).
Expose the same information through `tubeless check plan [--json]`.

## What the developer sees

For a checkout with `pnpm-lock.yaml`, `vitest.config.ts` and a Vitest dependency,
show the suggested commands in order and explain how Tubeless chose them.

```text
$ tubeless check plan
Detected checks (preview only, nothing executed)
Manager  pnpm
Lockfile pnpm-lock.yaml
install  pnpm install --frozen-lockfile
         Install dependencies using pnpm-lock.yaml.
test     pnpm exec vitest run  (requires install)
         Detected vitest.config.ts.
```

Include the package manager version when known. Warn that installation can
resolve new versions only when the plan includes an install without a lockfile.
For example, a package with just a `test` script that runs `node --test` needs
neither an install nor a warning.

## Which plan to show

Always call [`readDetectedNodeCheckPlan`](../src/check/node-check.ts) with the
working directory. It reads a regular `package.json` up to 64 KiB and the names
of regular files at the checkout root. Leave manager selection, script precedence
and runner inference to the [detector](../src/utilities/node-check/detect.ts).
Never import the project, load a test configuration, invoke a package manager
or start a check.

Keep the same behavior when `tubeless.check.json` exists. Switching to that
recipe automatically would change the JSON format and the meaning of the
command when someone adds a file. State this in help. Keep `tubeless plan`
for authored pipelines and leave explicit recipe execution and Cloud replay
to separate work.

## Scripting and exit codes

With `--json`, write the detector result as one newline-terminated JSON object.
An empty `package.json` object produces this result.

```json
{
  "version": 1,
  "recipe": "detected-node-check-v1",
  "packageManager": { "name": "npm", "version": null },
  "lockfile": null,
  "commands": []
}
```

Exit zero means discovery succeeded. Scripts should check `commands.length`
before assuming the project has checks. The JSON can include package script
bodies, so review it before sharing. In human output, show the suggested argv
with each argument quoted as needed and sanitize terminal control characters.

| Exit | Condition                                                                                | Output                                     |
| ---- | ---------------------------------------------------------------------------------------- | ------------------------------------------ |
| 0    | Help                                                                                     | Print usage without reading the checkout.  |
| 0    | Discovery succeeds                                                                       | Print the preview or “No checks detected.” |
| 1    | Missing or unknown operation, extra argument or unsupported flag                         | Print the standard usage error on stderr.  |
| 2    | Missing or unreadable package metadata                                                   | Identify the file that could not be read.  |
| 4    | Invalid, oversized or nonregular package file, conflicting managers or ambiguous runners | Explain what to correct before retrying.   |

For exits 2 and 4, use stderr in human mode. In JSON mode, write only
`{"ok":false,"error":{"message":"..."}}` to stdout. Keep raw file contents,
parser excerpts and stack traces out of diagnostics.

## Acceptance checks

- Compare successful JSON with the reader result for npm, pnpm, Bun and Yarn.
  Include a script-only checkout, an unlocked install and an empty project.
- Put throwing project and test configuration modules beside a malformed
  `tubeless.check.json`. Confirm discovery succeeds and leaves the checkout
  unchanged. Use a marker file to detect accidental script execution.
- Check both output streams and the exit code for each failure above. Reject
  conflicting evidence without printing a partial plan.
- Keep the existing [decoder test](../src/utilities/node-check/detect.test.ts)
  proving that an inferred plan cannot be passed to the explicit recipe runner.
