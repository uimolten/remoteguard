import { existsSync, readFileSync } from "node:fs";
import type { StandardFinding } from "./format.js";

/** Findings that were already there: `scan --baseline file.json` only fails on new ones. */
export interface Baseline {
  version: 1;
  ids: string[];
}

export function parseBaseline(text: string): string[] {
  const b = JSON.parse(text);
  // a baseline file, or the JSON output of an earlier scan
  const ids = Array.isArray(b) ? b : Array.isArray(b?.ids) ? b.ids : Array.isArray(b?.findings) ? b.findings.map((f: { id?: string }) => f.id) : undefined;
  if (!ids || ids.some((i: unknown) => typeof i !== "string")) throw new Error("not a RemoteGuard baseline (expected {version, ids})");
  return ids;
}

export const readBaseline = (file: string): string[] => (existsSync(file) ? parseBaseline(readFileSync(file, "utf8")) : []);

export const makeBaseline = (findings: StandardFinding[]): Baseline => ({ version: 1, ids: findings.map((f) => f.id).sort() });

export interface Comparison {
  new: StandardFinding[];
  remaining: StandardFinding[];
  /** Ids from the earlier run that no longer show up. */
  fixed: string[];
}

export function compare(previous: string[], now: StandardFinding[]): Comparison {
  const before = new Set(previous);
  const current = new Set(now.map((f) => f.id));
  return {
    new: now.filter((f) => !before.has(f.id)),
    remaining: now.filter((f) => before.has(f.id)),
    fixed: previous.filter((id) => !current.has(id)),
  };
}
