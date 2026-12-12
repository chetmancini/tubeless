import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function readWorkflow(path: string): unknown {
  return JSON.parse(
    execFileSync(
      "bun",
      [
        "-e",
        "console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(Bun.argv.at(-1)).text())))",
        fileURLToPath(new URL(`../${path}`, import.meta.url)),
      ],
      { encoding: "utf8" }
    )
  );
}
