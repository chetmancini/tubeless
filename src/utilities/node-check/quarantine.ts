import {
  decodeNodeCheckFileInventory,
  decodeNodeCheckFileRequest,
  normalizeNodeCheckFiles,
  selectNodeCheckFiles,
  type NodeCheckFileInventory,
  type NodeCheckRunRequest,
  type NodeCheckSelectedRequest,
} from "./files.js";

export function resolveNodeCheckCohort(
  rawInventory: unknown,
  rawRequest: unknown,
  rawQuarantine: unknown
) {
  const inventory = decodeNodeCheckFileInventory(rawInventory);
  const request = decodeNodeCheckFileRequest(rawRequest);
  if (request.mode === "inventory" || request.stepId !== inventory.stepId)
    throw new TypeError("Request must select files for the inventoried Vitest step.");
  const known = new Set(inventory.files);
  const requested = request.mode === "full" ? inventory.files : request.files;
  if (requested.some((path) => !known.has(path)))
    throw new TypeError("Request contains an unknown Vitest file.");
  const quarantine = normalizeNodeCheckFiles(rawQuarantine);
  if (quarantine.some((path) => !known.has(path)))
    throw new TypeError("Quarantine contains an unknown Vitest file.");
  const excluded = new Set(quarantine);
  const files: string[] = [];
  const excludedFiles: string[] = [];
  for (const path of requested) (excluded.has(path) ? excludedFiles : files).push(path);
  return { inventory, request, quarantine, files, excludedFiles };
}

/** Apply a caller-owned exact-path quarantine list to a request and report the exclusions. */
export function filterNodeCheckQuarantine(
  input: NodeCheckFileInventory,
  request: NodeCheckRunRequest,
  quarantine: readonly string[]
): {
  request: NodeCheckSelectedRequest | null;
  excludedFiles: string[];
} {
  const { inventory, files, excludedFiles } = resolveNodeCheckCohort(input, request, quarantine);
  return { request: selectNodeCheckFiles(inventory.stepId, files), excludedFiles };
}
