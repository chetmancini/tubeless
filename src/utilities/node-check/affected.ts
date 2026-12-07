import { isJsonObject } from "../canonical-json.js";
import {
  decodeNodeCheckFileInventory,
  isNodeCheckFilePath,
  selectNodeCheckFiles,
  type NodeCheckFileInventory,
  type NodeCheckSelectedRequest,
} from "./files.js";

/** Repository paths from a diff and the forward graph from file to direct dependencies. */
export interface NodeCheckAffectedInputs {
  changedFiles: readonly string[];
  dependencies: Readonly<Record<string, readonly string[]>>;
  /** Shared inputs whose change invalidates every test, such as setup scripts. */
  globalFiles?: readonly string[];
}

/** Walk reverse dependencies from changed paths. Unknown changed inputs conservatively select the inventory. */
export function selectAffectedNodeCheckFiles(
  input: NodeCheckFileInventory,
  { changedFiles, dependencies, globalFiles = [] }: NodeCheckAffectedInputs
): NodeCheckSelectedRequest | null {
  const inventory = decodeNodeCheckFileInventory(input);
  const globals = new Set([
    "package.json",
    "bun.lock",
    "tubeless.check.json",
    ...(inventory.configuration ? [inventory.configuration.path] : []),
    ...paths(globalFiles),
  ]);
  if (!isJsonObject(dependencies)) throw new TypeError("Invalid test dependency graph.");
  const dependents = new Map<string, string[]>();
  for (const file of inventory.files) dependents.set(file, []);
  for (const [file, imports] of Object.entries(dependencies)) {
    if (!isNodeCheckFilePath(file)) throw new TypeError("Invalid test dependency path.");
    if (!dependents.has(file)) dependents.set(file, []);
    for (const dependency of paths(imports)) {
      const entries = dependents.get(dependency);
      if (entries) entries.push(file);
      else dependents.set(dependency, [file]);
    }
  }
  const changed = paths(changedFiles);
  if (changed.some((file) => globals.has(file) || !dependents.has(file)))
    return selectNodeCheckFiles(inventory.stepId, inventory.files);

  const affected = new Set(changed);
  // Set iteration visits newly discovered dependents once, including in cyclic graphs.
  for (const file of affected)
    for (const dependent of dependents.get(file) ?? []) affected.add(dependent);
  return selectNodeCheckFiles(
    inventory.stepId,
    inventory.files.filter((file) => affected.has(file))
  );
}

function paths(value: unknown): string[] {
  if (!Array.isArray(value)) throw new TypeError("Expected an array of repository paths.");
  return Array.from(value, (path: unknown) => {
    if (!isNodeCheckFilePath(path)) throw new TypeError("Invalid repository-relative path.");
    return path;
  });
}
