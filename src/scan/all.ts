import { auditSource } from "../audit/audit.js";
import { auditInteractions } from "../audit/interactions.js";
import { type ProjectConfig, withConfig } from "../config.js";
import type { ModuleSource } from "../luau/handlers.js";
import { applyIgnores, type Ignored } from "../suppress.js";
import type { Finding } from "../types.js";
import { scanBackdoors } from "./backdoor.js";
import { scanClientTrust } from "./clienttrust.js";
import { auditDataStores } from "./datastore.js";
import { scanExposure } from "./exposure.js";
import { scanLogic } from "./logic.js";
import { classOf, clientOnly, finish, isLibrary, type ScanResult, type ScriptInput } from "./scripts.js";

export const CHECKS = ["remotes", "backdoors", "exposure", "datastore", "distance", "client", "logic"] as const;
export type Check = (typeof CHECKS)[number];

export interface AuditScriptsResult extends ScanResult {
  /** Findings the project chose to accept (ignore comments, remoteguard.json), with the reason given. */
  ignored: Ignored[];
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
export function auditScripts(scripts: ScriptInput[], checks: readonly Check[] = CHECKS, config: ProjectConfig = {}): AuditScriptsResult {
  return withConfig(config, () => runChecks(scripts, checks, config));
}

function runChecks(scripts: ScriptInput[], checks: readonly Check[], config: ProjectConfig): AuditScriptsResult {
  const on = new Set(checks);
  const findings: Finding[] = [];
  const handlers: AuditScriptsResult["handlers"] = [];
  const modules: ModuleSource[] = scripts.filter((s) => classOf(s) === "ModuleScript" && !clientOnly(s) && !isLibrary(s.path)).map((s) => ({ file: s.path, code: s.source }));

  for (const s of scripts) {
    if (!s.source || clientOnly(s) || isLibrary(s.path)) continue;
    if (on.has("remotes") || on.has("distance")) {
      const r = auditSource(s.source, s.path, modules.filter((m) => m.file !== s.path));
      for (const h of r.handlers) handlers.push({ path: h.file ?? s.path, remote: h.remote, kind: h.kind, via: h.via, line: h.startLine });
      for (const f of r.findings) {
        const isDistance = f.rule === "MISSING_DISTANCE_CHECK";
        if ((isDistance && on.has("distance")) || (!isDistance && on.has("remotes"))) findings.push(f);
      }
    }
    if (on.has("distance")) findings.push(...auditInteractions(s.source, s.path));
  }
  if (on.has("backdoors")) {
    // test harnesses load code with loadstring/setfenv all the time; a file the project doesn't map can't run in the game
    const outside = new Set(scripts.filter((s) => s.outside_project).map((s) => s.path));
    findings.push(...scanBackdoors(scripts).findings.map((f) =>
      outside.has(f.file ?? "") && (f.rule === "BACKDOOR_FENV" || f.rule === "BACKDOOR_LOADSTRING")
        ? { ...f, severity: "low" as const, detail: `${f.detail} This file is not part of the Rojo project, so it doesn't run in the game.` }
        : f));
  }
  if (on.has("exposure")) findings.push(...scanExposure(scripts).findings);
  if (on.has("datastore")) findings.push(...auditDataStores(scripts).findings);
  if (on.has("client")) findings.push(...scanClientTrust(scripts).findings);
  if (on.has("logic")) findings.push(...scanLogic(scripts).findings);

  // read-only remotes without a limiter: one line that lists them, not one finding each
  const quiet = findings.filter((f) => f.rule === "NO_RATE_LIMIT" && f.severity === "low");
  if (quiet.length > 1) {
    const names = [...new Set(quiet.map((f) => f.remote ?? "?"))];
    for (const f of quiet) findings.splice(findings.indexOf(f), 1);
    findings.push({
      rule: "NO_RATE_LIMIT", severity: "info", source: "static",
      title: `${names.length} remotes that change nothing have no per-player rate limit`,
      detail: `Remotes: ${names.slice(0, 30).join(", ")}${names.length > 30 ? `, and ${names.length - 30} more` : ""}. They don't give out anything, so spamming them only costs server time.`,
      fix: "Optional: put one shared limiter (RateLimiter) in front of all remotes.",
    });
  }

  // the DataStore audit repeats receipt / client-write findings from the remote audit
  const seen = new Set<string>();
  const unique = findings.filter((f) => {
    const k = `${f.rule}|${f.file ?? f.remote}|${f.line}|${f.param ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // a handler found in a module can be reported once per script that wires it: keep one
  const { findings: kept, ignored } = applyIgnores(unique, new Map(scripts.map((s) => [s.path, s.source])), config);
  return { ...finish(kept, scripts.length), handlers, ignored };
}
