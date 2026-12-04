import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { moduleReferences } from "./module-references.ts";

// This script is the only writer of the browser bundle. `tsconfig.json` excludes
// `src/studio/browser/entry.ts` so `tsrs` never emits a competing
// module over that path — an unfiltered compile would overwrite the bundle with
// an importing stub and break the served Studio client.

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const check = process.argv.includes("--check");

/**
 * @param {string} [root]
 * @returns {{ browser: string, cloudflare: string, declarations: string }}
 */
export function studioClientPaths(root = packageRoot) {
  return {
    browser: resolve(root, "dist/studio/browser/entry.js"),
    cloudflare: resolve(root, "dist/cloudflare/cloudflare-studio-client.js"),
    declarations: resolve(root, "dist/cloudflare/cloudflare-studio-client.d.ts"),
  };
}

/**
 * The Workers entry cannot read files, so ship the same bundle as a string module.
 * @param {string} source
 * @returns {string}
 */
export function cloudflareClientModule(source) {
  return `export const PIPELINE_RUN_STUDIO_CLIENT = ${JSON.stringify(source)};\n`;
}

/**
 * @param {string} js
 * @returns {string}
 */
export function compiledClientSource(js) {
  const withoutMaps = js.replace(/^\uFEFF?\/\/# sourceMappingURL=.*\r?\n?/gm, "");
  if (moduleReferences(withoutMaps).length > 0) {
    throw new Error(
      "Compiled studio client still contains a module import or re-export; cannot inline."
    );
  }
  return `${withoutMaps.replace(/\s+$/u, "")}\n`;
}

/**
 * @param {{ check?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function generateStudioClient({ check = false } = {}) {
  const source = await bundledClientSource();
  const paths = studioClientPaths();
  const outputs = [
    [paths.browser, source],
    [paths.cloudflare, cloudflareClientModule(source)],
    [paths.declarations, "export declare const PIPELINE_RUN_STUDIO_CLIENT: string;\n"],
  ];

  if (check) {
    for (const [path, expected] of outputs) {
      const actual = existsSync(path) ? readFileSync(path, "utf8") : undefined;
      if (actual !== expected) {
        throw new Error(`Generated ${relative(packageRoot, path)} is stale. Run: bun run build`);
      }
    }
    return;
  }

  for (const [path, contents] of outputs) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  rmSync(`${paths.browser}.map`, { force: true });
  process.stdout.write(`Generated ${relative(packageRoot, paths.browser)}\n`);
}

async function bundledClientSource() {
  if (typeof Bun === "undefined") {
    throw new Error("Generate the Studio client with Bun: bun scripts/generate-studio-client.mjs");
  }
  const result = await Bun.build({
    entrypoints: [resolve(packageRoot, "src/studio/browser/entry.ts")],
    format: "esm",
    minify: true,
    target: "browser",
  });
  if (!result.success || result.outputs.length !== 1) {
    const details = result.logs.map((log) => log.message).join("\n");
    throw new Error(`Studio client bundle failed.${details ? `\n${details}` : ""}`);
  }
  return compiledClientSource(await result.outputs[0].text());
}

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  await generateStudioClient({ check });
}
