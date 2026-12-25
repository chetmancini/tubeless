import { isJsonObject } from "../../utilities/canonical-json.js";
import { clonePlainJson, requireNonblankString } from "./binding.js";
import {
  HumanApprovalError,
  type StandingPermission,
  type StandingPermissionInput,
  type StandingPermissionStore,
} from "./types.js";

/** Configuration for an in-memory standing permission store. */
export interface MemoryStandingPermissionStoreOptions {
  readonly now?: () => number;
  readonly records?: Map<string, string>;
}

/**
 * Dependency-free in-memory store for explicit standing permissions.
 * Strictly separate from one-time approval receipts: approving an action never creates a standing permission.
 */
export function createMemoryStandingPermissionStore(
  options: MemoryStandingPermissionStoreOptions = {}
): StandingPermissionStore {
  const now = options.now ?? Date.now;
  const records = options.records ?? new Map<string, string>();

  const readPermission = (permissionId: string): StandingPermission | undefined => {
    const raw = records.get(permissionId);
    return raw === undefined ? undefined : (JSON.parse(raw) as StandingPermission);
  };

  return {
    async grant(input: StandingPermissionInput) {
      if (!isJsonObject(input)) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALID_REQUEST",
          "Standing permission input must be an object"
        );
      }
      const permissionId = requireNonblankString(input.permissionId, "permissionId");
      const account = requireNonblankString(input.account, "account");
      const grantedBy = requireNonblankString(input.grantedBy, "grantedBy");
      if (!isJsonObject(input.scope)) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALID_REQUEST",
          "Standing permission scope must be a plain JSON object"
        );
      }
      const scope = clonePlainJson(input.scope, "scope");
      if (
        input.expiresAtMs !== undefined &&
        (typeof input.expiresAtMs !== "number" || !Number.isFinite(input.expiresAtMs))
      ) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALID_REQUEST",
          "Standing permission expiresAtMs must be a finite number"
        );
      }
      if (records.has(permissionId)) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_CONFLICT",
          `Standing permission ${permissionId} already exists`
        );
      }
      const permission: StandingPermission = {
        permissionId,
        account,
        scope,
        grantedBy,
        grantedAtMs: now(),
        ...(input.expiresAtMs !== undefined ? { expiresAtMs: input.expiresAtMs } : {}),
      };
      records.set(permissionId, JSON.stringify(permission));
      return structuredClone(permission);
    },

    async revoke(permissionId) {
      const id = requireNonblankString(permissionId, "permissionId");
      const existing = readPermission(id);
      if (!existing) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_NOT_FOUND",
          `Standing permission ${id} was not found`
        );
      }
      if (existing.revokedAtMs !== undefined) return structuredClone(existing);
      const revoked: StandingPermission = { ...existing, revokedAtMs: now() };
      records.set(id, JSON.stringify(revoked));
      return structuredClone(revoked);
    },

    async list(filter) {
      const currentMs = now();
      const result: StandingPermission[] = [];
      for (const raw of records.values()) {
        const permission = JSON.parse(raw) as StandingPermission;
        if (filter?.account !== undefined && permission.account !== filter.account) continue;
        if (filter?.activeOnly) {
          if (permission.revokedAtMs !== undefined) continue;
          if (permission.expiresAtMs !== undefined && permission.expiresAtMs <= currentMs) continue;
        }
        result.push(permission);
      }
      return result;
    },

    async findMatch(query, matches) {
      const account = requireNonblankString(query.account, "account");
      const action = clonePlainJson(query.action, "action");
      const currentMs = query.nowMs ?? now();
      for (const raw of records.values()) {
        const permission = JSON.parse(raw) as StandingPermission;
        if (permission.account !== account) continue;
        if (permission.revokedAtMs !== undefined) continue;
        if (permission.expiresAtMs !== undefined && permission.expiresAtMs <= currentMs) continue;
        if (matches(structuredClone(permission), structuredClone(action))) {
          return structuredClone(permission);
        }
      }
      return undefined;
    },
  };
}
