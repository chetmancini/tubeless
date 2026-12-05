import { readFile } from "node:fs/promises";
import { parseReproductionManifest } from "../../utilities/reproduction-manifest.js";
import { reproduceCheck } from "./run.js";

// Invoked by the container engine with the verified source and trusted CLI package copied in.
try {
  const input = new URL("../../../", import.meta.url);
  const manifest = await parseReproductionManifest(await readFile(new URL("manifest.json", input)));
  const result = await reproduceCheck(manifest, new AbortController().signal, {
    source: new URL("source/", input),
    writeResourceSample(line) {
      process.stderr.write(line);
    },
  });
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "Reproduction failed."}\n`);
  process.exitCode = 1;
}
