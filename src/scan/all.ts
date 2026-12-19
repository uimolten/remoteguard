import { auditSource } from "../audit/audit.js";
import { auditInteractions } from "../audit/interactions.js";
import type { ModuleSource } from "../luau/handlers.js";
import type { Finding } from "../types.js";
import { scanBackdoors } from "./backdoor.js";
import { scanClientTrust } from "./clienttrust.js";
import { auditDataStores } from "./datastore.js";
import { scanExposure } from "./exposure.js";
import { classOf, finish, type ScanResult, type ScriptInput } from "./scripts.js";

export const CHECKS = ["remotes", "backdoors", "exposure", "datastore", "distance", "client"] as const;
export type Check = (typeof CHECKS)[number];

export interface AuditScriptsResult extends ScanResult {
  handlers: { path: string; remote: string; kind: string; via: string; line: number }[];
}

/** Parse the JSON printed by inventory_luau (or a bare array of {path, source}). */
export function parseInventory(json: string): ScriptInput[] {
  const parsed = JSON.parse(json);
  const list = Array.isArray(parsed) ? parsed : parsed.scripts;
  if (!Array.isArray(list)) throw new Error("expected {scripts: [...]} or an array of {path, source}");
  return list
    .filter((s: unknown): s is ScriptInput => !!s && typeof (s as ScriptInput).path === "string")
    .map((s) => ({ ...s, source: typeof s.source === "string" ? s.source : "" }));
}

/** Every check over a set of scripts: what "check my game" runs. */
export function auditScripts(scripts: ScriptInput[], checks: readonly Check[] = CHECKS): AuditScriptsResult {
  const on = new Set(checks);
  const findings: Finding[] = [];
  const handlers: AuditScriptsResult["handlers"] = [];
  const modules: ModuleSource[] = scripts.filter((s) => classOf(s) === "ModuleScript").map((s) => ({ file: s.path, code: s.source }));

  for (const s of scripts) {
    if (!s.source) continue;
    if (on.has("remotes") || on.has("distance")) {
      if (classOf(s) !== "LocalScript") {
        const r = auditSource(s.source, s.path, modules.filter((m) => m.file !== s.path));
        for (const h of r.handlers) handlers.push({ path: h.file ?? s.path, remote: h.remote, kind: h.kind, via: h.via, line: h.startLine });
        for (const f of r.findings) {
          const isDistance = f.rule === "MISSING_DISTANCE_CHECK";
          if ((isDistance && on.has("distance")) || (!isDistance && on.has("remotes"))) findings.push(f);
        }
      }
    }
    if (on.has("distance") && classOf(s) !== "LocalScript") findings.push(...auditInteractions(s.source, s.path));
  }
  if (on.has("backdoors")) findings.push(...scanBackdoors(scripts).findings);
  if (on.has("exposure")) findings.push(...scanExposure(scripts).findings);
  if (on.has("datastore")) findings.push(...auditDataStores(scripts).findings);
  if (on.has("client")) findings.push(...scanClientTrust(scripts).findings);

  // the DataStore audit repeats receipt / client-write findings from the remote audit
  const seen = new Set<string>();
  const unique = findings.filter((f) => {
    const k = `${f.rule}|${f.file ?? f.remote}|${f.line}|${f.param ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // a handler found in a module can be reported once per script that wires it: keep one
  return { ...finish(unique, scripts.length), handlers };
}
